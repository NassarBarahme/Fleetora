"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { DatePicker, DateRangePicker } from "@/components/ui/date-picker";

/** Isolated harness for the shared DatePicker (UI-00, OD-21, OD-29, OD-34). */
export default function DatePickerProbe() {
  const [submitted, setSubmitted] = useState("");
  return <main className="space-y-6 p-4 sm:p-8">
    <form noValidate className="max-w-md space-y-3" onSubmit={event => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      setSubmitted(["single", "moment", "from", "to"].map(key => String(data.get(key) ?? "")).join("|"));
    }}>
      <Label htmlFor="single">Delivery date</Label>
      <DatePicker id="single" name="single" defaultValue="2026-11-10" min="2026-11-02" max="2026-11-27" />
      <Label htmlFor="moment">Payment time</Label>
      <DatePicker id="moment" name="moment" withTime required />
      <Label htmlFor="period">Period</Label>
      <DateRangePicker id="period" fromName="from" toName="to" />
      <div className="flex gap-3"><Button type="submit">Save values</Button><Button type="reset">Reset values</Button></div>
      <output aria-label="Submitted values">{submitted}</output>
    </form>
  </main>;
}
