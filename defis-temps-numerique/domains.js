export function normalizeDomain(value) {
  let input = String(value ?? '').trim().toLowerCase();
  if (!input) return '';
  input = input.replace(/^[a-z][a-z0-9+.-]*:\/\//, '');
  input = input.split(/[/?#]/)[0];
  input = input.replace(/:\d+$/, '');
  input = input.replace(/^www\./, '');
  input = input.replace(/\.+$/, '');
  const label = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';
  const pattern = new RegExp(`^(?=.{1,253}$)${label}(?:\\.${label})+$`);
  return pattern.test(input) ? input : '';
}

export function hostnameOf(value) {
  try {
    return new URL(value).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

export function domainMatches(host, domain) {
  const normalizedHost = String(host || '').toLowerCase().replace(/^www\./, '');
  const normalizedDomain = normalizeDomain(domain);
  if (!normalizedHost || !normalizedDomain) return false;
  return normalizedHost === normalizedDomain || normalizedHost.endsWith(`.${normalizedDomain}`);
}

export function isHttpUrl(value) {
  try {
    const url = new URL(value);
    return (url.protocol === 'http:' || url.protocol === 'https:') && Boolean(url.hostname);
  } catch {
    return false;
  }
}

export function findMonitoredSite(sites, value) {
  const host = hostnameOf(value);
  if (!host) return null;
  return (sites || []).find(site => site.enabled !== false && domainMatches(host, site.domain)) || null;
}
