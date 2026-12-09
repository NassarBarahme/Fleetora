/** The administrator-editable fields of a warehouse, in a stable order. */
export const EDITABLE_FIELDS = [
  'name',
  'address',
  'phone',
  'contactName',
  'openingHours',
  'instructions',
  'latitude',
  'longitude',
] as const;

export type EditableField = (typeof EDITABLE_FIELDS)[number];

export type WarehouseEditable = {
  name: string;
  address: string;
  phone: string | null;
  contactName: string | null;
  openingHours: string | null;
  instructions: string | null;
  latitude: number | null;
  longitude: number | null;
};

/** OD-201: names are unique per company ignoring letter case and repeated spaces. */
export function nameKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

/** Fills the optional fields so a write always carries the complete editable record. */
export function editable(
  input: Pick<WarehouseEditable, 'name' | 'address'> &
    Partial<WarehouseEditable>,
): WarehouseEditable {
  return {
    name: input.name,
    address: input.address,
    phone: input.phone ?? null,
    contactName: input.contactName ?? null,
    openingHours: input.openingHours ?? null,
    instructions: input.instructions ?? null,
    latitude: input.latitude ?? null,
    longitude: input.longitude ?? null,
  };
}

/** OD-203: the audit record names what changed, never the values. */
export function changedFields(
  before: WarehouseEditable,
  after: WarehouseEditable,
): EditableField[] {
  return EDITABLE_FIELDS.filter((field) => before[field] !== after[field]);
}
