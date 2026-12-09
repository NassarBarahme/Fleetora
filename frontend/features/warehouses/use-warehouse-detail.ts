"use client";
import { useEffect, useRef, useState } from "react";
import { unstable_rethrow } from "next/navigation";
import { readClient } from "@/lib/api/read.client";
import type {
  WarehouseDetailResult,
  WarehouseScope,
} from "./warehouses.types";

// Same shape as useWarehouseRead: the result is keyed by user, company, warehouse
// and attempt, so a different signed-in user never sees the previous result.
export function useWarehouseDetail(id: string, scope: WarehouseScope) {
  const [attempt, setAttempt] = useState(0);
  const [response, setResponse] = useState<{
    key: string;
    result: WarehouseDetailResult;
  } | null>(null);
  const pending = useRef<{
    key: string;
    task: Promise<WarehouseDetailResult>;
  } | null>(null);
  const { userId, companyId } = scope;
  const key = JSON.stringify([userId, companyId, id, attempt]);
  useEffect(() => {
    let active = true;
    if (pending.current?.key !== key) {
      const task = readClient("warehouseDetail", { userId, companyId }, { id });
      pending.current = { key, task };
    }
    void pending.current.task
      .then((result) => {
        if (active) setResponse({ key, result });
      })
      .catch((error) => {
        unstable_rethrow(error);
        if (active) setResponse({ key, result: { status: "unavailable" } });
      });
    return () => {
      active = false;
    };
  }, [key, userId, companyId, id]);
  return {
    result: response?.key === key ? response.result : null,
    retry: () => setAttempt((value) => value + 1),
  };
}
