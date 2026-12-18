import { z } from "zod";

export const LED8_BAUD_RATES = [2400, 9600] as const;
export type Led8BaudRate = (typeof LED8_BAUD_RATES)[number];

const usbId = z.number().int().min(0).max(0xffff);

/**
 * The till's customer display choice, kept in this device's localStorage
 * (each till has its own hardware). The USB ids identify the granted port
 * for silent reconnection; a motherboard COM port has none.
 */
export const customerDisplaySettingsSchema = z.object({
  kind: z.enum(["text", "led8"]),
  baudRate: z.union([z.literal(2400), z.literal(9600)]),
  usbVendorId: usbId.optional(),
  usbProductId: usbId.optional(),
});

export type CustomerDisplaySettings = z.infer<typeof customerDisplaySettingsSchema>;
export type CustomerDisplayKind = CustomerDisplaySettings["kind"];
