/// OD-27: display only; the stored/API string and label payload stay canonical.
String trackingNumberText(String value) =>
    RegExp(r'^[1-9][0-9]{9}$').hasMatch(value)
    ? '${value.substring(0, 3)} ${value.substring(3, 6)} ${value.substring(6)}'
    : value;
