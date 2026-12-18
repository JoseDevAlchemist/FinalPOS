"use client";

import { useSyncExternalStore } from "react";

import { getLed8State, getServerLed8State, subscribeLed8 } from "@/lib/customer-display-led8";

export function useLed8Display() {
  return useSyncExternalStore(subscribeLed8, getLed8State, getServerLed8State);
}
