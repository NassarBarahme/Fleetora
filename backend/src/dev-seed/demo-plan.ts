/**
 * Static, deterministic description of the local demo tenant. Every record has a
 * natural key (email, phone, plate, name or merchant reference) so a rerun can
 * detect what already exists. Contact details are fictional.
 */
export const DEMO_EMAIL_DOMAIN = 'demo.fleetora.test';

export const DEMO_COMPANY = {
  name: 'DEMO-Company',
  phone: '+970 9 233 4455',
  address: 'نابلس، شارع فيصل',
  currency: 'ILS',
  admin: { name: 'خالد المصري', email: `admin@${DEMO_EMAIL_DOMAIN}` },
  headquarters: {
    latitude: 32.2227,
    longitude: 35.2621,
    address: 'نابلس، شارع فيصل، عمارة الشامي',
    locality: 'نابلس',
    street: 'شارع فيصل',
    landmark: 'قرب دوار الشهداء',
  },
  warehouse: {
    name: 'مستودع نابلس الرئيسي',
    address: 'نابلس، المنطقة الصناعية الشرقية',
  },
  plan: 'الخطة التجارية القياسية',
} as const;

export const DEMO_STAFF = [
  { role: 'ACCOUNTANT', name: 'ليلى حمدان', email: `accountant@${DEMO_EMAIL_DOMAIN}` },
  { role: 'OPERATIONS', name: 'يوسف عبد الهادي', email: `operations@${DEMO_EMAIL_DOMAIN}` },
] as const;

export const DEMO_DRIVERS = [
  { name: 'محمود دويكات', phone: '+970599100201' },
  { name: 'إياد الشيخ', phone: '+970599100202' },
  { name: 'عمر بشارات', phone: '+970569100203' },
  { name: 'فادي طوقان', phone: '+970599100204' },
] as const;

/** Driver index each vehicle is assigned to. */
export const DEMO_VEHICLES = [
  { type: 'VAN', manufacturer: 'Volkswagen', model: 'Caddy', plateNumber: '7-4521-95', driver: 0 },
  { type: 'CAR', manufacturer: 'Hyundai', model: 'Accent', plateNumber: '7-3318-96', driver: 1 },
  { type: 'MOTORCYCLE', manufacturer: 'Honda', model: 'PCX 150', plateNumber: '7-9042-97', driver: 2 },
] as const;

export const DEMO_ZONES = [
  { city: 'نابلس', name: 'نابلس - المدينة', baseFee: '15.00', lat: 32.2211, lng: 35.2544 },
  { city: 'رام الله', name: 'رام الله والبيرة', baseFee: '20.00', lat: 31.9038, lng: 35.2034 },
  { city: 'جنين', name: 'جنين - المدينة', baseFee: '20.00', lat: 32.4637, lng: 35.2952 },
  { city: 'طولكرم', name: 'طولكرم - المدينة', baseFee: '20.00', lat: 32.3104, lng: 35.0286 },
  { city: 'قلقيلية', name: 'قلقيلية - المدينة', baseFee: '20.00', lat: 32.1897, lng: 34.9706 },
  { city: 'سلفيت', name: 'سلفيت - المدينة', baseFee: '20.00', lat: 32.0833, lng: 35.1806 },
  { city: 'الخليل', name: 'الخليل - المدينة', baseFee: '25.00', lat: 31.5326, lng: 35.0998 },
  { city: 'بيت لحم', name: 'بيت لحم - المدينة', baseFee: '25.00', lat: 31.7054, lng: 35.2024 },
] as const;
export type DemoCity = (typeof DEMO_ZONES)[number]['city'];

export type MerchantActivation = 'ACTIVE' | 'PENDING_INVITED' | 'PENDING';
export const DEMO_MERCHANTS: readonly {
  key: string;
  name: string;
  contactName: string;
  phone: string;
  city: DemoCity;
  pickupAddress: string;
  activation: MerchantActivation;
}[] = [
  { key: 'yasmeen', name: 'بوتيك الياسمين', contactName: 'رنا الشكعة', phone: '+970599300101', city: 'نابلس', pickupAddress: 'نابلس، شارع رفيديا، مقابل مخبز الأمل', activation: 'ACTIVE' },
  { key: 'kunafa', name: 'حلويات جبل النار', contactName: 'سامي العالول', phone: '+970599300102', city: 'نابلس', pickupAddress: 'نابلس، البلدة القديمة، سوق الحدادين', activation: 'ACTIVE' },
  { key: 'books', name: 'مكتبة الكرمل', contactName: 'هالة البرغوثي', phone: '+970569300103', city: 'رام الله', pickupAddress: 'رام الله، شارع ركب، قرب دوار المنارة', activation: 'ACTIVE' },
  { key: 'electro', name: 'إلكترونيات الشمال', contactName: 'باسل جرار', phone: '+970599300104', city: 'جنين', pickupAddress: 'جنين، شارع حيفا، مجمع الزهراء التجاري', activation: 'ACTIVE' },
  { key: 'perfume', name: 'عطور الخليل', contactName: 'نور التميمي', phone: '+970599300105', city: 'الخليل', pickupAddress: 'الخليل، شارع عين سارة', activation: 'PENDING_INVITED' },
  { key: 'pantry', name: 'بيت المونة البلدية', contactName: 'منى قعدان', phone: '+970569300106', city: 'طولكرم', pickupAddress: 'طولكرم، شارع نابلس، قرب البلدية', activation: 'PENDING' },
  { key: 'olive', name: 'متجر الزيتون', contactName: 'أحمد صالح', phone: '+970599300107', city: 'نابلس', pickupAddress: 'نابلس، شارع فيصل، قرب البلدية', activation: 'ACTIVE' },
];
export const merchantOwnerEmail = (key: string) =>
  `owner.${key}@${DEMO_EMAIL_DOMAIN}`;

export const REACHABLE_STATUSES = [
  'CREATED',
  'CANCELLED',
  'RECEIVED_FROM_MERCHANT',
  'AT_WAREHOUSE',
  'ASSIGNED',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'FAILED_DELIVERY',
  'RETURN_IN_PROGRESS',
  'RETURNED_TO_WAREHOUSE',
  'RETURNED_TO_MERCHANT',
] as const;
export type DemoStatus = (typeof REACHABLE_STATUSES)[number];
/** No transition leads into these legacy statuses, so the seed cannot produce them. */
export const UNREACHABLE_LEGACY_STATUSES = [
  'READY_FOR_DISPATCH',
  'PICKED_UP',
  'RESCHEDULED',
  'ON_HOLD',
  'RETURNED',
] as const;

/** Outcome codes: final state and the route taken to reach it. */
export type Outcome =
  | 'CREATED'
  | 'CANCELLED'
  | 'RECEIVED'
  | 'WAREHOUSE'
  | 'ASSIGNED'
  | 'OUT'
  | 'DELIVERED'
  | 'DELIVERED_RETRY'
  | 'FAILED'
  | 'RETURNING'
  | 'RETURNED_WAREHOUSE'
  | 'RETURNED_MERCHANT';

export type PickupStage = 'REQUESTED' | 'PROPOSED' | 'CONFIRMED' | 'RECEIVED';
export type DemoPickup = {
  method: 'COMPANY_PICKUP' | 'WAREHOUSE_DROPOFF';
  stage: PickupStage;
};
export type DemoParcel = {
  reference: string;
  outcome: Outcome;
  recipientName: string;
  recipientPhone: string;
  city: DemoCity;
  destination: string;
  description: string;
  pieces: number;
  /** Final customer amount in ILS; '0.00' means prepaid. */
  amount: string;
  failureReason: string;
  returnReason: 'UNREACHABLE' | 'WRONG_ADDRESS' | 'CUSTOMER_REFUSED';
  collect: boolean;
  remit: boolean;
};
export type DemoBatch = {
  key: string;
  merchant: number;
  /** Driver index for pickup and delivery. */
  driver: number;
  /**
   * Days before the seed's reference day (0 = today). Day-0 batches step back
   * `hoursEarlier * 10` minutes and never cross midnight; older ones step back hours.
   */
  daysAgo: number;
  hoursEarlier: number;
  pickup: DemoPickup | null;
  parcels: DemoParcel[];
};

const RECIPIENTS = [
  'محمد أبو صالح', 'أحمد عودة', 'سارة الخطيب', 'آية النتشة', 'عبد الله حنني',
  'رهف دراغمة', 'إبراهيم شتية', 'ديما عرفات', 'مصطفى الأغا', 'هبة السعدي',
  'حسن زيود', 'لينا عبد الحق', 'وسيم كمال', 'تسنيم مرعي', 'قصي الجعبري',
  'جنى عويضات', 'أنس صوالحة', 'ميس الطيبي', 'كريم بني عودة', 'رغد أبو بكر',
  'زيد عمرو', 'نسرين قزمار', 'معتز اشتيوي', 'شهد يعيش', 'طارق الحاج',
];
const STREETS: Record<DemoCity, readonly string[]> = {
  'نابلس': ['شارع رفيديا، قرب جامعة النجاح', 'المخفية، شارع الجامعة القديم', 'شارع عمان، قرب مسجد الحاج نمر'],
  'رام الله': ['الماصيون، قرب دوار الساعة', 'الطيرة، شارع المعارض', 'البيرة، شارع القدس'],
  'جنين': ['شارع أبو بكر، قرب المستشفى الحكومي', 'حي البساتين، شارع الناصرة'],
  'طولكرم': ['شارع شويكة، قرب جامعة خضوري', 'حي ارتاح، الشارع الرئيسي'],
  'قلقيلية': ['شارع نابلس، قرب حديقة الحيوانات', 'حي النقار، شارع المدارس'],
  'سلفيت': ['شارع الجامعة، قرب البلدية', 'الحي الشرقي، شارع الشهداء'],
  'الخليل': ['شارع عين سارة، قرب جامعة الخليل', 'رأس الجورة، شارع السلام'],
  'بيت لحم': ['شارع المهد، قرب ساحة المهد', 'بيت ساحور، شارع الكنائس'],
};
const GOODS: readonly [string, number][] = [
  ['فستان سهرة', 1], ['حذاء رياضي', 1], ['كنافة نابلسية - صدر كبير', 1],
  ['علبة معمول مشكل', 2], ['مجموعة روايات عربية', 3], ['كتب جامعية', 2],
  ['سماعات لاسلكية', 1], ['شاحن وكابل', 2], ['ساعة ذكية', 1], ['عباءة مطرزة', 1],
];
const AMOUNTS = [
  '85.00', '120.00', '45.00', '260.00', '75.50', '150.00', '95.00', '320.00',
  '60.00', '180.00', '210.00', '55.00', '135.50', '480.00', '90.00', '640.00',
];
const FAILURES: readonly [string, DemoParcel['returnReason']][] = [
  ['العميل لا يرد على الهاتف', 'UNREACHABLE'],
  ['العنوان غير واضح ولم يتم الوصول', 'WRONG_ADDRESS'],
  ['العميل رفض استلام الطرد', 'CUSTOMER_REFUSED'],
];
const CITY_ROTATION: Record<number, readonly DemoCity[]> = {
  0: ['نابلس', 'نابلس', 'رام الله', 'طولكرم'],
  1: ['نابلس', 'نابلس', 'نابلس', 'سلفيت'],
  2: ['رام الله', 'رام الله', 'بيت لحم', 'نابلس'],
  3: ['جنين', 'جنين', 'نابلس', 'قلقيلية', 'الخليل'],
};

type BatchSpec = [
  key: string,
  merchant: number,
  driver: number,
  daysAgo: number,
  hoursEarlier: number,
  pickup: DemoPickup | null,
  outcomes: Outcome[],
];
const COMPANY = (stage: PickupStage): DemoPickup => ({ method: 'COMPANY_PICKUP', stage });
const DROPOFF = (stage: PickupStage): DemoPickup => ({ method: 'WAREHOUSE_DROPOFF', stage });
const BATCHES: readonly BatchSpec[] = [
  ['B01', 0, 0, 0, 2, null, ['CREATED', 'CREATED', 'CANCELLED']],
  ['B02', 1, 1, 0, 3, COMPANY('REQUESTED'), ['CREATED', 'CREATED']],
  ['B03', 2, 2, 0, 4, COMPANY('PROPOSED'), ['CREATED', 'CREATED']],
  ['B04', 3, 3, 0, 6, COMPANY('RECEIVED'), ['RECEIVED', 'ASSIGNED', 'OUT', 'FAILED']],
  ['B05', 0, 0, 1, 3, DROPOFF('RECEIVED'), ['WAREHOUSE', 'WAREHOUSE', 'ASSIGNED', 'OUT']],
  ['B06', 1, 1, 1, 5, COMPANY('CONFIRMED'), ['CREATED', 'CREATED']],
  ['B07', 2, 2, 2, 4, COMPANY('RECEIVED'), ['OUT', 'OUT', 'DELIVERED', 'FAILED']],
  ['B08', 3, 3, 2, 7, COMPANY('RECEIVED'), ['DELIVERED', 'DELIVERED', 'FAILED', 'WAREHOUSE']],
  ['B09', 0, 1, 3, 5, COMPANY('RECEIVED'), ['DELIVERED', 'DELIVERED', 'DELIVERED_RETRY', 'RETURNING']],
  ['B10', 1, 0, 4, 6, DROPOFF('RECEIVED'), ['DELIVERED', 'DELIVERED', 'FAILED']],
  ['B11', 2, 2, 5, 3, COMPANY('RECEIVED'), ['DELIVERED', 'DELIVERED', 'RETURNED_WAREHOUSE']],
  ['B12', 3, 3, 6, 4, COMPANY('RECEIVED'), ['DELIVERED', 'DELIVERED_RETRY', 'DELIVERED']],
  ['B13', 0, 0, 6, 8, null, ['CANCELLED']],
  ['B14', 0, 1, 7, 5, COMPANY('RECEIVED'), ['DELIVERED', 'DELIVERED', 'RETURNED_MERCHANT']],
  ['B15', 1, 0, 8, 4, COMPANY('RECEIVED'), ['DELIVERED', 'DELIVERED', 'DELIVERED']],
  ['B16', 2, 2, 9, 6, DROPOFF('RECEIVED'), ['DELIVERED', 'DELIVERED', 'RETURNED_MERCHANT']],
  ['B17', 3, 3, 10, 3, COMPANY('RECEIVED'), ['DELIVERED', 'DELIVERED', 'DELIVERED', 'RETURNED_WAREHOUSE']],
  ['B18', 0, 1, 11, 5, COMPANY('RECEIVED'), ['DELIVERED', 'DELIVERED_RETRY', 'DELIVERED']],
  ['B19', 1, 0, 12, 4, COMPANY('RECEIVED'), ['DELIVERED', 'DELIVERED', 'RETURNED_MERCHANT']],
  ['B20', 2, 2, 13, 6, COMPANY('RECEIVED'), ['DELIVERED', 'DELIVERED', 'DELIVERED']],
  ['B21', 3, 3, 13, 9, null, ['CANCELLED']],
];

const DELIVERED_OUTCOMES = new Set<Outcome>(['DELIVERED', 'DELIVERED_RETRY']);

export function demoBatches(): DemoBatch[] {
  let serial = 0;
  return BATCHES.map(([key, merchant, driver, daysAgo, hoursEarlier, pickup, outcomes]) => ({
    key,
    merchant,
    driver,
    daysAgo,
    hoursEarlier,
    pickup,
    parcels: outcomes.map((outcome, index) => {
      const n = serial++;
      const cities = CITY_ROTATION[merchant] ?? ['نابلس'];
      const city = cities[n % cities.length] ?? 'نابلس';
      const streets = STREETS[city];
      const [description, pieces] = GOODS[(n + merchant) % GOODS.length] ?? ['طرد', 1];
      const [failureReason, returnReason] = FAILURES[n % FAILURES.length] ?? ['العميل لا يرد على الهاتف', 'UNREACHABLE'];
      // Every seventh parcel is prepaid; the rest carry cash on delivery.
      const amount = n % 7 === 3 ? '0.00' : (AMOUNTS[n % AMOUNTS.length] ?? '100.00');
      const collect = DELIVERED_OUTCOMES.has(outcome) && amount !== '0.00' && daysAgo >= 3;
      return {
        reference: `DEMO-${key}-${index + 1}`,
        outcome,
        recipientName: RECIPIENTS[n % RECIPIENTS.length] ?? 'محمد أبو صالح',
        recipientPhone: `+97059${(8200100 + n * 37).toString().padStart(7, '0')}`,
        city,
        destination: `${city}، ${streets[n % streets.length] ?? streets[0]}`,
        description,
        pieces,
        amount,
        failureReason,
        returnReason,
        collect,
        remit: collect && daysAgo >= 6,
      };
    }),
  }));
}

/** Statuses a parcel passes through after CREATED, in order. */
export function parcelPath(batch: DemoBatch, parcel: DemoParcel): DemoStatus[] {
  if (parcel.outcome === 'CREATED') return [];
  if (parcel.outcome === 'CANCELLED') return ['CANCELLED'];
  const dropoff = batch.pickup?.method === 'WAREHOUSE_DROPOFF';
  const received: DemoStatus[] = dropoff ? ['AT_WAREHOUSE'] : ['RECEIVED_FROM_MERCHANT'];
  const out: DemoStatus[] = [...received, 'ASSIGNED', 'OUT_FOR_DELIVERY'];
  const failed: DemoStatus[] = [...out, 'FAILED_DELIVERY'];
  const returning: DemoStatus[] = [...failed, 'RETURN_IN_PROGRESS'];
  switch (parcel.outcome) {
    case 'RECEIVED':
      return received;
    case 'WAREHOUSE':
      return dropoff ? received : [...received, 'AT_WAREHOUSE'];
    case 'ASSIGNED':
      return [...received, 'ASSIGNED'];
    case 'OUT':
      return out;
    case 'DELIVERED':
      return [...out, 'DELIVERED'];
    case 'DELIVERED_RETRY':
      return [...failed, 'OUT_FOR_DELIVERY', 'DELIVERED'];
    case 'FAILED':
      return failed;
    case 'RETURNING':
      return returning;
    case 'RETURNED_WAREHOUSE':
      return [...returning, 'RETURNED_TO_WAREHOUSE'];
    case 'RETURNED_MERCHANT':
      return [...returning, 'RETURNED_TO_WAREHOUSE', 'RETURNED_TO_MERCHANT'];
  }
}
