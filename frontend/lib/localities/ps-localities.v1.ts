/**
 * Palestinian cities and towns for headquarters search (OD-25).
 *
 * Version: ps-localities.v1 (2026-11-28).
 * Coverage: West Bank, Jerusalem and the Gaza Strip, about 150 localities.
 * Source: compiled for Fleetora from publicly available place-centre coordinates
 * (OpenStreetMap place nodes, GeoNames and Wikipedia gazetteer entries), rounded to
 * four decimals. Coordinates are APPROXIMATE town centres; they position the map and
 * label the nearest town only. The pin chosen by the user sets the exact location.
 *
 * Client-only display data: the backend never trusts or derives anything from it.
 * Replace with Phase 4 localities when they exist; never edit this version in place —
 * publish a new versioned file instead.
 */
export const PS_LOCALITIES_VERSION = "ps-localities.v1";

export type LocalityRegion = "west-bank" | "jerusalem" | "gaza";
export type Governorate =
  | "jerusalem" | "ramallah" | "nablus" | "jenin" | "tubas" | "tulkarm" | "qalqilya"
  | "salfit" | "jericho" | "bethlehem" | "hebron"
  | "north-gaza" | "gaza" | "deir-al-balah" | "khan-yunis" | "rafah";

export type Locality = {
  id: string;
  en: string;
  ar: string;
  latitude: number;
  longitude: number;
  region: LocalityRegion;
  governorate: Governorate;
};

export const GOVERNORATE_NAMES: Record<Governorate, { en: string; ar: string }> = {
  jerusalem: { en: "Jerusalem", ar: "القدس" },
  ramallah: { en: "Ramallah & Al-Bireh", ar: "رام الله والبيرة" },
  nablus: { en: "Nablus", ar: "نابلس" },
  jenin: { en: "Jenin", ar: "جنين" },
  tubas: { en: "Tubas", ar: "طوباس" },
  tulkarm: { en: "Tulkarm", ar: "طولكرم" },
  qalqilya: { en: "Qalqilya", ar: "قلقيلية" },
  salfit: { en: "Salfit", ar: "سلفيت" },
  jericho: { en: "Jericho", ar: "أريحا" },
  bethlehem: { en: "Bethlehem", ar: "بيت لحم" },
  hebron: { en: "Hebron", ar: "الخليل" },
  "north-gaza": { en: "North Gaza", ar: "شمال غزة" },
  gaza: { en: "Gaza", ar: "غزة" },
  "deir-al-balah": { en: "Deir al-Balah", ar: "دير البلح" },
  "khan-yunis": { en: "Khan Yunis", ar: "خان يونس" },
  rafah: { en: "Rafah", ar: "رفح" },
};

type Row = [id: string, en: string, ar: string, latitude: number, longitude: number, governorate: Governorate];

const ROWS: Row[] = [
  // Jerusalem governorate
  ["jerusalem", "Jerusalem", "القدس", 31.778, 35.2354, "jerusalem"],
  ["beit-hanina", "Beit Hanina", "بيت حنينا", 31.829, 35.219, "jerusalem"],
  ["shuafat", "Shu'fat", "شعفاط", 31.817, 35.235, "jerusalem"],
  ["silwan", "Silwan", "سلوان", 31.768, 35.237, "jerusalem"],
  ["al-eizariya", "Al-Eizariya", "العيزرية", 31.771, 35.266, "jerusalem"],
  ["abu-dis", "Abu Dis", "أبو ديس", 31.762, 35.262, "jerusalem"],
  ["al-ram", "Al-Ram", "الرام", 31.85, 35.233, "jerusalem"],
  ["anata", "Anata", "عناتا", 31.811, 35.261, "jerusalem"],
  ["hizma", "Hizma", "حزما", 31.834, 35.262, "jerusalem"],
  ["qalandiya", "Qalandiya", "قلنديا", 31.865, 35.215, "jerusalem"],
  ["bir-nabala", "Bir Nabala", "بير نبالا", 31.853, 35.205, "jerusalem"],
  ["beit-iksa", "Beit Iksa", "بيت إكسا", 31.819, 35.189, "jerusalem"],
  ["jaba-jerusalem", "Jaba' (Jerusalem)", "جبع (القدس)", 31.859, 35.26, "jerusalem"],
  ["al-jib", "Al-Jib", "الجيب", 31.847, 35.186, "jerusalem"],
  ["beit-safafa", "Beit Safafa", "بيت صفافا", 31.74, 35.205, "jerusalem"],
  ["sur-baher", "Sur Baher", "صور باهر", 31.74, 35.23, "jerusalem"],
  ["jabal-al-mukabbir", "Jabal al-Mukabbir", "جبل المكبر", 31.754, 35.242, "jerusalem"],
  ["al-tur", "At-Tur", "الطور", 31.779, 35.244, "jerusalem"],
  ["wadi-al-joz", "Wadi al-Joz", "وادي الجوز", 31.788, 35.234, "jerusalem"],
  ["kafr-aqab", "Kafr Aqab", "كفر عقب", 31.875, 35.219, "jerusalem"],
  ["sheikh-jarrah", "Sheikh Jarrah", "الشيخ جراح", 31.793, 35.231, "jerusalem"],
  ["ras-al-amud", "Ras al-Amud", "راس العمود", 31.77, 35.244, "jerusalem"],
  ["biddu", "Biddu", "بدو", 31.825, 35.156, "jerusalem"],
  ["qatanna", "Qatanna", "قطنة", 31.819, 35.118, "jerusalem"],
  ["beit-surik", "Beit Surik", "بيت سوريك", 31.82, 35.142, "jerusalem"],
  ["al-sawahra", "As-Sawahira ash-Sharqiya", "السواحرة الشرقية", 31.75, 35.255, "jerusalem"],

  // Ramallah & Al-Bireh
  ["ramallah", "Ramallah", "رام الله", 31.9038, 35.2034, "ramallah"],
  ["al-bireh", "Al-Bireh", "البيرة", 31.91, 35.216, "ramallah"],
  ["beitunia", "Beitunia", "بيتونيا", 31.896, 35.164, "ramallah"],
  ["birzeit", "Birzeit", "بيرزيت", 31.972, 35.196, "ramallah"],
  ["silwad", "Silwad", "سلواد", 31.98, 35.26, "ramallah"],
  ["sinjil", "Sinjil", "سنجل", 32.033, 35.266, "ramallah"],
  ["turmus-ayya", "Turmus Ayya", "ترمسعيا", 32.036, 35.286, "ramallah"],
  ["al-mazraa-ash-sharqiya", "Al-Mazra'a ash-Sharqiya", "المزرعة الشرقية", 31.997, 35.273, "ramallah"],
  ["deir-dibwan", "Deir Dibwan", "دير دبوان", 31.91, 35.27, "ramallah"],
  ["beit-rima", "Beit Rima", "بيت ريما", 32.033, 35.095, "ramallah"],
  ["kafr-malik", "Kafr Malik", "كفر مالك", 31.945, 35.315, "ramallah"],
  ["ein-yabrud", "Ein Yabrud", "عين يبرود", 31.948, 35.244, "ramallah"],
  ["nilin", "Ni'lin", "نعلين", 31.95, 35.023, "ramallah"],
  ["bilin", "Bil'in", "بلعين", 31.927, 35.073, "ramallah"],
  ["deir-abu-mashal", "Deir Abu Mash'al", "دير أبو مشعل", 32.017, 35.073, "ramallah"],
  ["abwein", "Abwein", "عبوين", 32.045, 35.203, "ramallah"],
  ["jifna", "Jifna", "جفنا", 31.964, 35.214, "ramallah"],
  ["al-jalazone", "Al-Jalazone", "الجلزون", 31.944, 35.214, "ramallah"],
  ["beit-liqya", "Beit Liqya", "بيت لقيا", 31.872, 35.065, "ramallah"],
  ["kafr-nima", "Kafr Ni'ma", "كفر نعمة", 31.915, 35.115, "ramallah"],
  ["al-mughayyir", "Al-Mughayyir", "المغير", 32.017, 35.33, "ramallah"],
  ["rantis", "Rantis", "رنتيس", 32.047, 35.017, "ramallah"],
  ["beit-sira", "Beit Sira", "بيت سيرا", 31.882, 35.045, "ramallah"],
  ["taybeh", "Taybeh", "الطيبة", 31.953, 35.301, "ramallah"],
  ["deir-jarir", "Deir Jarir", "دير جرير", 31.966, 35.328, "ramallah"],
  ["al-mazraa-al-qibliya", "Al-Mazra'a al-Qibliya", "المزرعة القبلية", 31.957, 35.138, "ramallah"],
  ["kobar", "Kobar", "كوبر", 32.008, 35.165, "ramallah"],
  ["atara", "Atara", "عطارة", 32.006, 35.192, "ramallah"],

  // Nablus
  ["nablus", "Nablus", "نابلس", 32.2211, 35.2544, "nablus"],
  ["huwara", "Huwara", "حوارة", 32.153, 35.257, "nablus"],
  ["beita", "Beita", "بيتا", 32.144, 35.287, "nablus"],
  ["asira-ash-shamaliya", "Asira ash-Shamaliya", "عصيرة الشمالية", 32.25, 35.26, "nablus"],
  ["qabalan", "Qabalan", "قبلان", 32.1, 35.283, "nablus"],
  ["aqraba", "Aqraba", "عقربا", 32.127, 35.344, "nablus"],
  ["beit-furik", "Beit Furik", "بيت فوريك", 32.205, 35.338, "nablus"],
  ["sebastia", "Sebastia", "سبسطية", 32.277, 35.193, "nablus"],
  ["burin", "Burin", "بورين", 32.183, 35.243, "nablus"],
  ["jammain", "Jamma'in", "جماعين", 32.129, 35.2, "nablus"],
  ["awarta", "Awarta", "عورتا", 32.161, 35.286, "nablus"],
  ["beit-iba", "Beit Iba", "بيت إيبا", 32.229, 35.2, "nablus"],
  ["talluza", "Talluza", "طلوزة", 32.266, 35.293, "nablus"],
  ["balata", "Balata", "بلاطة", 32.212, 35.286, "nablus"],
  ["al-lubban-ash-sharqiya", "Al-Lubban ash-Sharqiya", "اللبن الشرقية", 32.073, 35.238, "nablus"],
  ["qusra", "Qusra", "قصرة", 32.087, 35.317, "nablus"],
  ["duma", "Duma", "دوما", 32.063, 35.364, "nablus"],
  ["tell", "Tell", "تل", 32.203, 35.21, "nablus"],
  ["beit-dajan", "Beit Dajan", "بيت دجن", 32.197, 35.36, "nablus"],
  ["salem", "Salem", "سالم", 32.215, 35.33, "nablus"],

  // Jenin
  ["jenin", "Jenin", "جنين", 32.4594, 35.3009, "jenin"],
  ["qabatiya", "Qabatiya", "قباطية", 32.41, 35.281, "jenin"],
  ["yabad", "Ya'bad", "يعبد", 32.447, 35.171, "jenin"],
  ["arraba", "Arraba", "عرابة", 32.404, 35.2, "jenin"],
  ["silat-al-harithiya", "Silat al-Harithiya", "سيلة الحارثية", 32.511, 35.231, "jenin"],
  ["burqin", "Burqin", "برقين", 32.456, 35.26, "jenin"],
  ["al-yamun", "Al-Yamun", "اليامون", 32.487, 35.231, "jenin"],
  ["jaba-jenin", "Jaba' (Jenin)", "جبع (جنين)", 32.322, 35.219, "jenin"],
  ["meithalun", "Meithalun", "ميثلون", 32.35, 35.273, "jenin"],
  ["zababdeh", "Zababdeh", "الزبابدة", 32.387, 35.326, "jenin"],
  ["silat-ad-dhahr", "Silat ad-Dhahr", "سيلة الظهر", 32.315, 35.183, "jenin"],
  ["kafr-rai", "Kafr Ra'i", "كفر راعي", 32.379, 35.15, "jenin"],
  ["deir-abu-daif", "Deir Abu Da'if", "دير أبو ضعيف", 32.46, 35.36, "jenin"],
  ["faqqua", "Faqqu'a", "فقوعة", 32.505, 35.37, "jenin"],
  ["kafr-dan", "Kafr Dan", "كفر دان", 32.483, 35.256, "jenin"],
  ["ajja", "Ajja", "عجة", 32.35, 35.238, "jenin"],

  // Tubas
  ["tubas", "Tubas", "طوباس", 32.3209, 35.3698, "tubas"],
  ["tammun", "Tammun", "طمون", 32.285, 35.385, "tubas"],
  ["aqqaba", "Aqqaba", "عقابا", 32.34, 35.333, "tubas"],
  ["tayasir", "Tayasir", "تياسير", 32.342, 35.4, "tubas"],
  ["bardala", "Bardala", "بردلة", 32.412, 35.495, "tubas"],

  // Tulkarm
  ["tulkarm", "Tulkarm", "طولكرم", 32.3104, 35.0286, "tulkarm"],
  ["anabta", "Anabta", "عنبتا", 32.307, 35.117, "tulkarm"],
  ["bala", "Bal'a", "بلعا", 32.333, 35.108, "tulkarm"],
  ["attil", "Attil", "عتيل", 32.368, 35.073, "tulkarm"],
  ["deir-al-ghusun", "Deir al-Ghusun", "دير الغصون", 32.354, 35.08, "tulkarm"],
  ["qaffin", "Qaffin", "قفين", 32.433, 35.083, "tulkarm"],
  ["illar", "Illar", "علار", 32.37, 35.107, "tulkarm"],
  ["zeita", "Zeita", "زيتا", 32.406, 35.064, "tulkarm"],
  ["kafr-al-labad", "Kafr al-Labad", "كفر اللبد", 32.3, 35.13, "tulkarm"],

  // Qalqilya
  ["qalqilya", "Qalqilya", "قلقيلية", 32.1897, 34.9706, "qalqilya"],
  ["azzun", "Azzun", "عزون", 32.175, 35.058, "qalqilya"],
  ["hableh", "Habla", "حبلة", 32.166, 34.979, "qalqilya"],
  ["kafr-thulth", "Kafr Thulth", "كفر ثلث", 32.166, 35.043, "qalqilya"],
  ["jayyus", "Jayyus", "جيوس", 32.199, 35.035, "qalqilya"],
  ["kafr-qaddum", "Kafr Qaddum", "كفر قدوم", 32.219, 35.117, "qalqilya"],
  ["imatain", "Immatain", "إماتين", 32.184, 35.13, "qalqilya"],

  // Salfit
  ["salfit", "Salfit", "سلفيت", 32.0846, 35.1813, "salfit"],
  ["bidya", "Bidya", "بديا", 32.113, 35.079, "salfit"],
  ["kifl-haris", "Kifl Haris", "كفل حارس", 32.115, 35.158, "salfit"],
  ["deir-istiya", "Deir Istiya", "دير استيا", 32.131, 35.136, "salfit"],
  ["az-zawiya", "Az-Zawiya", "الزاوية", 32.087, 35.03, "salfit"],
  ["kafr-ad-dik", "Kafr ad-Dik", "كفر الديك", 32.08, 35.09, "salfit"],

  // Jericho
  ["jericho", "Jericho", "أريحا", 31.857, 35.444, "jericho"],
  ["al-auja", "Al-Auja", "العوجا", 31.95, 35.46, "jericho"],
  ["al-jiftlik", "Al-Jiftlik", "الجفتلك", 32.14, 35.49, "jericho"],
  ["aqabat-jabr", "Aqabat Jabr", "عقبة جبر", 31.847, 35.438, "jericho"],

  // Bethlehem
  ["bethlehem", "Bethlehem", "بيت لحم", 31.7054, 35.2024, "bethlehem"],
  ["beit-jala", "Beit Jala", "بيت جالا", 31.715, 35.187, "bethlehem"],
  ["beit-sahour", "Beit Sahour", "بيت ساحور", 31.7, 35.225, "bethlehem"],
  ["al-khader", "Al-Khader", "الخضر", 31.692, 35.166, "bethlehem"],
  ["tuqu", "Tuqu'", "تقوع", 31.64, 35.216, "bethlehem"],
  ["zatara", "Za'tara", "زعترة", 31.67, 35.258, "bethlehem"],
  ["beit-fajjar", "Beit Fajjar", "بيت فجار", 31.624, 35.156, "bethlehem"],
  ["husan", "Husan", "حوسان", 31.708, 35.133, "bethlehem"],
  ["nahalin", "Nahalin", "نحالين", 31.689, 35.122, "bethlehem"],
  ["battir", "Battir", "بتير", 31.729, 35.137, "bethlehem"],
  ["al-ubeidiya", "Al-Ubeidiya", "العبيدية", 31.717, 35.293, "bethlehem"],
  ["artas", "Artas", "أرطاس", 31.691, 35.189, "bethlehem"],
  ["ad-doha", "Ad-Doha", "الدوحة", 31.698, 35.18, "bethlehem"],
  ["dar-salah", "Dar Salah", "دار صلاح", 31.717, 35.26, "bethlehem"],

  // Hebron
  ["hebron", "Hebron", "الخليل", 31.5326, 35.0998, "hebron"],
  ["halhul", "Halhul", "حلحول", 31.58, 35.099, "hebron"],
  ["dura", "Dura", "دورا", 31.507, 35.028, "hebron"],
  ["yatta", "Yatta", "يطا", 31.446, 35.089, "hebron"],
  ["bani-naim", "Bani Na'im", "بني نعيم", 31.516, 35.164, "hebron"],
  ["sair", "Sa'ir", "سعير", 31.58, 35.145, "hebron"],
  ["ash-shuyukh", "Ash-Shuyukh", "الشيوخ", 31.56, 35.15, "hebron"],
  ["beit-ummar", "Beit Ummar", "بيت أمر", 31.62, 35.103, "hebron"],
  ["ad-dhahiriya", "Ad-Dhahiriya", "الظاهرية", 31.41, 34.97, "hebron"],
  ["as-samu", "As-Samu'", "السموع", 31.4, 35.064, "hebron"],
  ["tarqumiya", "Tarqumiya", "ترقوميا", 31.576, 35.017, "hebron"],
  ["idhna", "Idhna", "إذنا", 31.559, 34.975, "hebron"],
  ["beit-kahil", "Beit Kahil", "بيت كاحل", 31.554, 35.043, "hebron"],
  ["taffuh", "Taffuh", "تفوح", 31.539, 35.049, "hebron"],
  ["surif", "Surif", "صوريف", 31.65, 35.065, "hebron"],
  ["kharas", "Kharas", "خاراس", 31.615, 35.043, "hebron"],
  ["beit-awwa", "Beit Awwa", "بيت عوا", 31.508, 34.948, "hebron"],
  ["al-karmil", "Al-Karmil", "الكرمل", 31.427, 35.131, "hebron"],
  ["deir-samit", "Deir Samit", "دير سامت", 31.513, 34.971, "hebron"],
  ["beit-ula", "Beit Ula", "بيت أولا", 31.597, 35.017, "hebron"],
  ["al-arroub", "Al-Arroub", "العروب", 31.622, 35.132, "hebron"],
  ["nuba", "Nuba", "نوبا", 31.619, 35.023, "hebron"],

  // Gaza Strip
  ["gaza", "Gaza City", "غزة", 31.5017, 34.4668, "gaza"],
  ["al-rimal", "Al-Rimal", "الرمال", 31.52, 34.445, "gaza"],
  ["shujaiyya", "Ash-Shuja'iyya", "الشجاعية", 31.5, 34.48, "gaza"],
  ["al-zeitoun", "Az-Zeitoun", "الزيتون", 31.49, 34.46, "gaza"],
  ["sheikh-radwan", "Sheikh Radwan", "الشيخ رضوان", 31.525, 34.47, "gaza"],
  ["tel-al-hawa", "Tel al-Hawa", "تل الهوى", 31.505, 34.45, "gaza"],
  ["al-shati", "Al-Shati", "الشاطئ", 31.53, 34.445, "gaza"],
  ["jabalia", "Jabalia", "جباليا", 31.53, 34.483, "north-gaza"],
  ["beit-lahia", "Beit Lahia", "بيت لاهيا", 31.546, 34.495, "north-gaza"],
  ["beit-hanoun", "Beit Hanoun", "بيت حانون", 31.54, 34.537, "north-gaza"],
  ["deir-al-balah", "Deir al-Balah", "دير البلح", 31.417, 34.35, "deir-al-balah"],
  ["nuseirat", "Nuseirat", "النصيرات", 31.447, 34.392, "deir-al-balah"],
  ["al-bureij", "Al-Bureij", "البريج", 31.44, 34.403, "deir-al-balah"],
  ["al-maghazi", "Al-Maghazi", "المغازي", 31.422, 34.387, "deir-al-balah"],
  ["az-zawayda", "Az-Zawayda", "الزوايدة", 31.433, 34.37, "deir-al-balah"],
  ["khan-yunis", "Khan Yunis", "خان يونس", 31.3462, 34.3063, "khan-yunis"],
  ["bani-suheila", "Bani Suheila", "بني سهيلا", 31.342, 34.326, "khan-yunis"],
  ["abasan-al-kabira", "Abasan al-Kabira", "عبسان الكبيرة", 31.32, 34.345, "khan-yunis"],
  ["khuzaa", "Khuza'a", "خزاعة", 31.309, 34.36, "khan-yunis"],
  ["al-qarara", "Al-Qarara", "القرارة", 31.378, 34.338, "khan-yunis"],
  ["rafah", "Rafah", "رفح", 31.2969, 34.2455, "rafah"],
  ["al-shoka", "Al-Shoka", "الشوكة", 31.29, 34.28, "rafah"],
];

const regionOf = (governorate: Governorate): LocalityRegion =>
  governorate === "jerusalem" ? "jerusalem"
    : ["north-gaza", "gaza", "deir-al-balah", "khan-yunis", "rafah"].includes(governorate) ? "gaza"
      : "west-bank";

export const PS_LOCALITIES: readonly Locality[] = ROWS.map(([id, en, ar, latitude, longitude, governorate]) => ({
  id, en, ar, latitude, longitude, governorate, region: regionOf(governorate),
}));
