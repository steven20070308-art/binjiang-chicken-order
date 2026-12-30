// 用 Google Routes API 算攤位到客人地址的行車距離（公尺）。
// 算不出來時一定回傳錯誤，不猜運費。
const COARSE = ['country', 'locality', 'postal_code', 'administrative_area_level_1', 'administrative_area_level_2', 'administrative_area_level_3', 'route'];
export async function distance(env, address) {
  if (!env.GOOGLE_MAPS_API_KEY || !env.SHOP_ADDRESS) return { error: 'unavailable' };
  try {
    const res = await fetch(env.MAPS_URL || 'https://routes.googleapis.com/directions/v2:computeRoutes', {
      method: 'POST', signal: AbortSignal.timeout(8000),
      headers: { 'content-type': 'application/json', 'x-goog-api-key': env.GOOGLE_MAPS_API_KEY, 'x-goog-fieldmask': 'routes.distanceMeters,geocodingResults' },
      body: JSON.stringify({ origin: { address: env.SHOP_ADDRESS }, destination: { address }, travelMode: 'DRIVE', regionCode: 'tw', languageCode: 'zh-TW' }),
    });
    if (!res.ok) { console.error('maps status', res.status); return { error: res.status === 400 || res.status === 404 ? 'address' : 'unavailable' }; }
    const j = await res.json(), to = j.geocodingResults?.destination;
    if (!to || to.partialMatch || !to.type?.length || to.type.every(t => COARSE.includes(t) || t === 'political')) return { error: 'address' };
    const m = j.routes?.[0]?.distanceMeters;
    return Number.isFinite(m) ? { meters: m } : { error: 'address' };
  } catch (e) { console.error('maps failed', e.name); return { error: 'unavailable' }; }
}
