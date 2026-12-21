import type { Ending, SendFormat } from "./traffic";
import type { SerialSettings } from "./useSerialConnection";

export const defaultSerial: SerialSettings = {
  port: "", baudRate: 115200, dataBits: 8, stopBits: 1, parity: "none", flowControl: "none",
};

export type SendOptions = { format: SendFormat; ending: Ending };
export const defaultSend: SendOptions = { format: "text", ending: "crlf" };
