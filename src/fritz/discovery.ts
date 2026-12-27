import { normalizeBaseUrl } from './auth';

export interface MyFritzDiscoveryResult {
  ok: boolean;
  remoteUrl?: string;
  dynDnsName?: string;
  port?: number;
  enabled?: boolean;
  reason?: string;
}

function extractSoapTag(xml: string, tag: string): string | null {
  const match = xml.match(new RegExp(`<${tag}[^>]*>([^<]*)</${tag}>`, 'i'));
  return match ? match[1].trim() : null;
}

/**
 * Best-effort auto-discovery of the FRITZ!Box MyFRITZ! remote HTTPS URL
 * while connected to home Wi-Fi using the local TR-064 X_AVM-DE_MyFritz:GetInfo action.
 */
export async function discoverMyFritzUrl(
  localUrl: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 3000
): Promise<MyFritzDiscoveryResult> {
  const normalizedLocal = normalizeBaseUrl(localUrl, 'http');
  if (!normalizedLocal) {
    return { ok: false, reason: 'Enter a local FRITZ!Box address first (e.g. http://fritz.box).' };
  }

  let hostname: string;
  try {
    hostname = new URL(normalizedLocal).hostname;
  } catch {
    return { ok: false, reason: 'Invalid local FRITZ!Box address.' };
  }

  const soapBody = `<?xml version="1.0" encoding="utf-8"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">
  <s:Body>
    <u:GetInfo xmlns:u="urn:dslforum-org:service:X_AVM-DE_MyFritz:1" />
  </s:Body>
</s:Envelope>`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(`http://${hostname}:49000/upnp/control/x_myfritz`, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/xml; charset="utf-8"',
        SOAPAction: '"urn:dslforum-org:service:X_AVM-DE_MyFritz:1#GetInfo"',
      },
      body: soapBody,
      signal: controller.signal,
    });

    if (res.status === 401) {
      return {
        ok: false,
        reason:
          'FRITZ!Box requires login for auto-detection. Copy the Internet Address from fritz.box → Internet → Permit Access → FRITZ!Box Services.',
      };
    }

    if (!res.ok) {
      return {
        ok: false,
        reason: `FRITZ!Box returned HTTP ${res.status}. Copy the MyFRITZ! URL manually from fritz.box.`,
      };
    }

    const xml = await res.text();
    const enabled = extractSoapTag(xml, 'NewEnabled') === '1';
    const dynDnsName = extractSoapTag(xml, 'NewDynDNSName') || '';
    const portStr = extractSoapTag(xml, 'NewPort') || '';
    const port = Number(portStr);

    if (!enabled || !dynDnsName) {
      return {
        ok: false,
        enabled: false,
        reason:
          'MyFRITZ! Internet Access is not enabled on your FRITZ!Box yet. Enable it under Internet → MyFRITZ! Account & Permit Access → FRITZ!Box Services.',
      };
    }

    const validPort = Number.isFinite(port) && port > 0 ? port : 443;
    const remoteUrl =
      validPort === 443 ? `https://${dynDnsName}` : `https://${dynDnsName}:${validPort}`;

    return {
      ok: true,
      remoteUrl,
      dynDnsName,
      port: validPort,
      enabled: true,
    };
  } catch {
    return {
      ok: false,
      reason:
        'Could not reach FRITZ!Box on home Wi-Fi (port 49000). Make sure you are on home Wi-Fi or paste your MyFRITZ! URL manually.',
    };
  } finally {
    clearTimeout(timer);
  }
}
