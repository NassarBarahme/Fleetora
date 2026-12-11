import 'package:fleetora_driver/core/errors/error_reporter.dart';
import 'package:fleetora_driver/core/security/redact.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

class _Recorder implements ErrorReporter {
  final reports = <ErrorReport>[];
  @override
  void report(ErrorReport report) => reports.add(report);
}

const _jwt =
    'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyLTEiLCJyb2xlIjoiRFJJVkVSIn0.c2lnbmF0dXJlLXZhbHVlLTEyMw';

/// Everything that must never reach a reporter (OD-227).
final _secrets = [
  'eyJ',
  'abc.def.ghi',
  '970599123456',
  '0599100202',
  '1000000007',
  '100 000 0007',
  'Rana',
  'rana@example.com',
  '31.903812',
  '5.250',
];

StateError _leaky() => StateError(
  'Bearer $_jwt {"refreshToken":"abc.def.ghi","recipientName":"Rana Odeh",'
  '"trackingNumber":"1000000007","phone":"0599100202"} call +970599123456 '
  'parcel 100 000 0007 at 31.903812, 35.203411 collect 5.250 JOD '
  'mail rana@example.com',
);

void main() {
  group('OD-227 redactForReport', () {
    test('removes tokens, phones and tracking numbers, grouped or not', () {
      final out = redactForReport(_leaky().toString());
      for (final secret in _secrets) {
        expect(out, isNot(contains(secret)), reason: secret);
      }
      expect(out, contains('[tracking]'));
    });

    test('keeps plain diagnostics readable', () {
      const text =
          'RenderFlex overflowed by 35 pixels on the right (status 503, attempt 2).';
      expect(redactForReport(text), text);
    });
  });

  group('OD-227 ErrorReporter seam', () {
    test('the default reporter sends nothing and accepts any report', () {
      const reporter = NoopErrorReporter();
      expect(
        () => reporter.report(
          errorReportOf(_leaky(), null, source: 'flutter', release: true),
        ),
        returnsNormally,
      );
    });

    test('release: the reporter gets a redacted message and no stack', () {
      final recorder = _Recorder();
      reportError(
        _leaky(),
        StackTrace.current,
        release: true,
        sink: (_) {},
        reporter: recorder,
        source: 'platform',
      );
      final report = recorder.reports.single;
      expect(report.type, 'StateError');
      expect(report.source, 'platform');
      expect(report.stack, isNull);
      for (final secret in _secrets) {
        expect(report.message, isNot(contains(secret)), reason: secret);
      }
    });

    test('debug: the stack is kept, redacted', () {
      final recorder = _Recorder();
      reportError(
        StateError('for +970599123456'),
        StackTrace.current,
        release: false,
        sink: (_) {},
        reporter: recorder,
      );
      final report = recorder.reports.single;
      expect(report.stack, contains('error_reporter_test.dart'));
      expect(report.message, isNot(contains('970599')));
    });

    test('a failing reporter never breaks error handling', () {
      final lines = <String>[];
      expect(
        () => reportError(
          StateError('boom'),
          null,
          release: true,
          sink: lines.add,
          reporter: _Throwing(),
        ),
        returnsNormally,
      );
      expect(lines, hasLength(1));
    });

    testWidgets('installErrorReporting routes framework and platform errors '
        'to the reporter, redacted', (tester) async {
      final recorder = _Recorder();
      final previousFlutter = FlutterError.onError;
      final previousPlatform = PlatformDispatcher.instance.onError;
      final previousBuilder = ErrorWidget.builder;
      addTearDown(() {
        FlutterError.onError = previousFlutter;
        PlatformDispatcher.instance.onError = previousPlatform;
        ErrorWidget.builder = previousBuilder;
      });
      installErrorReporting(reporter: recorder, sink: (_) {});
      FlutterError.onError!(
        FlutterErrorDetails(exception: _leaky(), stack: StackTrace.current),
      );
      final handled = PlatformDispatcher.instance.onError!(
        StateError('token $_jwt'),
        StackTrace.current,
      );
      expect(handled, isTrue);
      expect(recorder.reports.map((r) => r.source), ['flutter', 'platform']);
      for (final report in recorder.reports) {
        for (final secret in _secrets) {
          expect(report.message, isNot(contains(secret)), reason: secret);
        }
      }
    });

    testWidgets('a widget that fails to build shows the calm error message, '
        'not the error text', (tester) async {
      await tester.pumpWidget(
        calmErrorWidget(FlutterErrorDetails(exception: _leaky())),
      );
      expect(find.text('Something went wrong. Go back and try again.'), findsOneWidget);
      expect(find.text('حدث خطأ. ارجع وحاول مرة أخرى.'), findsOneWidget);
      expect(find.textContaining('Rana'), findsNothing);
    });

    test('profile and release builds install the calm error widget', () {
      final previousFlutter = FlutterError.onError;
      final previousPlatform = PlatformDispatcher.instance.onError;
      final previousBuilder = ErrorWidget.builder;
      try {
        installErrorReporting(sink: (_) {}, calmErrors: true);
        expect(ErrorWidget.builder, same(calmErrorWidget));
      } finally {
        FlutterError.onError = previousFlutter;
        PlatformDispatcher.instance.onError = previousPlatform;
        ErrorWidget.builder = previousBuilder;
      }
    });
  });
}

class _Throwing implements ErrorReporter {
  @override
  void report(ErrorReport report) => throw StateError('vendor down');
}
