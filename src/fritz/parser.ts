import { XMLParser } from 'fast-xml-parser';
import { decodeAhaTemp, decodeTenthCelsius, normalizeAin } from './encoding';
import type { Room, RoomMode } from './types';

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  parseTagValue: false, // Keep strings so leading zeros in AINs & empty tags stay explicit
  parseAttributeValue: false,
  trimValues: true,
  isArray: (tagName) => tagName === 'device' || tagName === 'group',
});

function parseBool(raw: unknown): boolean {
  if (raw === true || raw === 1) return true;
  if (typeof raw === 'string') return raw.trim() === '1' || raw.trim().toLowerCase() === 'true';
  return false;
}

function parseIntOrNull(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(String(raw).trim());
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

function parseTimestampOrNull(raw: unknown): number | null {
  const n = parseIntOrNull(raw);
  return n !== null && n > 0 ? n : null;
}

interface RawDeviceNode {
  '@_identifier'?: string;
  '@_productname'?: string;
  '@_fwversion'?: string;
  name?: string;
  present?: string;
  txbusy?: string;
  battery?: string;
  batterylow?: string;
  temperature?: {
    celsius?: string;
    offset?: string;
  };
  hkr?: {
    tist?: string;
    tsoll?: string;
    absenk?: string;
    komfort?: string;
    battery?: string;
    batterylow?: string;
    lock?: string;
    devicelock?: string;
    errorcode?: string;
    windowopenactiv?: string;
    windowopenactiveendtime?: string;
    boostactive?: string;
    boostactiveendtime?: string;
    holidayactive?: string;
    summeractive?: string;
    nextchange?: {
      endperiod?: string;
      tchange?: string;
    };
  };
}

function normalizeDevice(raw: RawDeviceNode): Room | null {
  // Only include radiator thermostats (devices with an <hkr> block)
  if (!raw || !raw.hkr) return null;

  const rawAin = raw['@_identifier'];
  if (!rawAin) return null;

  const hkr = raw.hkr;
  const decodedTarget = decodeAhaTemp(hkr.tsoll);
  const decodedComfort = decodeAhaTemp(hkr.komfort);
  const decodedEco = decodeAhaTemp(hkr.absenk);
  const decodedNext = decodeAhaTemp(hkr.nextchange?.tchange);

  const boostActive = parseBool(hkr.boostactive);
  const windowOpenActive = parseBool(hkr.windowopenactiv);

  let mode: RoomMode = 'heat';
  if (windowOpenActive) {
    mode = 'window-open';
  } else if (boostActive) {
    mode = 'boost';
  } else if (decodedTarget.mode === 'off') {
    mode = 'off';
  } else if (decodedTarget.mode === 'on') {
    mode = 'on';
  }

  // Prefer temperature/celsius (0.1 C resolution, offset-adjusted) over hkr/tist (0.5 C)
  const currentC =
    decodeTenthCelsius(raw.temperature?.celsius) ?? decodeAhaTemp(hkr.tist).celsius;
  const offsetC = decodeTenthCelsius(raw.temperature?.offset);

  // Report notes: check battery & batterylow under both <device> and <hkr>
  const batteryPct = parseIntOrNull(raw.battery) ?? parseIntOrNull(hkr.battery);
  const batteryLow = parseBool(raw.batterylow) || parseBool(hkr.batterylow);

  return {
    ain: normalizeAin(rawAin),
    name: raw.name || normalizeAin(rawAin),
    productName: raw['@_productname'] || 'FRITZ!Smart Thermo',
    fwVersion: raw['@_fwversion'] || '',
    present: parseBool(raw.present),
    txBusy: parseBool(raw.txbusy),
    currentC,
    offsetC,
    targetC: decodedTarget.celsius,
    mode,
    comfortC: decodedComfort.celsius,
    ecoC: decodedEco.celsius,
    batteryPct,
    batteryLow,
    boostActive,
    boostEndsAt: boostActive ? parseTimestampOrNull(hkr.boostactiveendtime) : null,
    windowOpenActive,
    windowOpenEndsAt: windowOpenActive
      ? parseTimestampOrNull(hkr.windowopenactiveendtime)
      : null,
    nextChangeAt: parseTimestampOrNull(hkr.nextchange?.endperiod),
    nextChangeC: decodedNext.celsius,
    holidayActive: parseBool(hkr.holidayactive),
    summerActive: parseBool(hkr.summeractive),
    errorCode: parseIntOrNull(hkr.errorcode) ?? 0,
    lock: parseBool(hkr.lock),
    deviceLock: parseBool(hkr.devicelock),
  };
}

/**
 * Parse XML from getdevicelistinfos into normalized Room[].
 */
export function parseDeviceListXml(xml: string): Room[] {
  const parsed = xmlParser.parse(xml) as {
    devicelist?: { device?: RawDeviceNode[] };
  };
  const devices = parsed?.devicelist?.device ?? [];
  return devices
    .map(normalizeDevice)
    .filter((room): room is Room => room !== null);
}

/**
 * Parse XML from getdeviceinfos (single <device> root) into a normalized Room.
 */
export function parseSingleDeviceXml(xml: string): Room | null {
  const parsed = xmlParser.parse(xml) as {
    device?: RawDeviceNode[] | RawDeviceNode;
  };
  const node = Array.isArray(parsed?.device) ? parsed.device[0] : parsed?.device;
  return node ? normalizeDevice(node) : null;
}
