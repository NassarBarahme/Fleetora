import { expect, test } from "@playwright/test";
import { driverInitials } from "./driver-initials";

test("UI-00 initials skip the Arabic definite article at the start of a name part", () => {
  expect(driverInitials("إياد الشيخ")).toBe("إش");
  expect(driverInitials("الحسن العلي")).toBe("حع");
  expect(driverInitials("محمد عبد الرحمن")).toBe("مر");
  expect(driverInitials("  إياد   الشيخ  ")).toBe("إش");
});
test("UI-00 initials keep first + last for other names", () => {
  expect(driverInitials("Amina Driver")).toBe("AD");
  expect(driverInitials("Amina Sara Driver")).toBe("AD");
  expect(driverInitials("Alan Ali")).toBe("AA");
  expect(driverInitials("ألاء سالم")).toBe("أس");
  expect(driverInitials("علي")).toBe("ع");
  expect(driverInitials("الشيخ")).toBe("ش");
  expect(driverInitials("Amina")).toBe("A");
  // A part that is only the article stays as written.
  expect(driverInitials("ال")).toBe("ا");
  expect(driverInitials("   ")).toBe("?");
});
