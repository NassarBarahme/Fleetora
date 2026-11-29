/// Same accepted mobile forms and Palestinian-prefix precedence as driver login.
String? normalizeMobilePhone(String input) {
  if (input.length > 40 || !RegExp(r'^[+\d ()-]+$').hasMatch(input)) {
    return null;
  }
  var phone = input.replaceAll(RegExp(r'[ ()-]'), '');
  if (phone.startsWith('00')) phone = '+${phone.substring(2)}';
  if (RegExp(r'^05[69]\d{7}$').hasMatch(phone)) {
    phone = '+970${phone.substring(1)}';
  } else if (RegExp(r'^05\d{8}$').hasMatch(phone)) {
    phone = '+972${phone.substring(1)}';
  }
  return RegExp(r'^\+(9705[69]\d{7}|9725\d{8})$').hasMatch(phone)
      ? phone
      : null;
}
