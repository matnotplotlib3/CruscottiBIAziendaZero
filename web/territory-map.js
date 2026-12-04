const SVG_NS = 'http://www.w3.org/2000/svg';
const WIDTH = 900;
const HEIGHT = 620;
const PROVINCE_ORDER = ['BL', 'TV', 'VI', 'VE', 'VR', 'PD', 'RO'];
const ULSS_COLORS = ['#03045E', '#0077B6', '#00B4D8', '#5E60CE', '#023E8A', '#006D8F', '#4361A1', '#0096C7', '#7B78CF'];
const number = value => new Intl.NumberFormat('it-IT').format(value);
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

function coordinates(value, output) {
  if (typeof value[0] === 'number') { output.push(value); return; }
  for (const child of value) coordinates(child, output);
}

function geometryPath(geometry, project) {
  const polygons = geometry.type === 'MultiPolygon' ? geometry.coordinates : [geometry.coordinates];
  return polygons.map(polygon => polygon.map(ring => ring.map((point, index) => {
    const [x, y] = project(point);
    return `${index ? 'L' : 'M'}${x.toFixed(2)},${y.toFixed(2)}`;
  }).join(' ') + ' Z').join(' ')).join(' ');
}

function paddedViewBox(box) {
  let x = box.x - 30;
  let y = box.y - 30;
  let width = box.width + 60;
  let height = box.height + 60;
  const ratio = WIDTH / HEIGHT;
  if (width / height > ratio) { const extra = width / ratio - height; y -= extra / 2; height += extra; }
  else { const extra = height * ratio - width; x -= extra / 2; width += extra; }
  return `${x.toFixed(2)} ${y.toFixed(2)} ${width.toFixed(2)} ${height.toFixed(2)}`;
}

export async function mountTerritoryMap(container, { initialProvince = 'TUTTE', onProvinceChange } = {}) {
  const [shapesResponse, sitesResponse] = await Promise.all([
    fetch('/veneto-province.geojson', { cache: 'no-store' }),
    fetch('/api/territory', { cache: 'no-store' })
  ]);
  if (!shapesResponse.ok || !sitesResponse.ok) throw new Error('Dati geografici non disponibili. Verifica il CSV compatto e riavvia il server.');
  const [shapes, payload] = await Promise.all([shapesResponse.json(), sitesResponse.json()]);
  const sites = payload.sites;
  if (shapes.features?.length !== 7 || !Array.isArray(sites) || !sites.length) throw new Error('Confini o sedi non completi.');
  if (!container.isConnected) return null;

  const allCoordinates = [];
  for (const feature of shapes.features) coordinates(feature.geometry.coordinates, allCoordinates);
  const cosLatitude = Math.cos(45.5 * Math.PI / 180);
  const xs = allCoordinates.map(([lon]) => lon * cosLatitude);
  const ys = allCoordinates.map(([, lat]) => lat);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const scale = Math.min((WIDTH - 78) / (maxX - minX), (HEIGHT - 78) / (maxY - minY));
  const offsetX = (WIDTH - (maxX - minX) * scale) / 2;
  const offsetY = (HEIGHT - (maxY - minY) * scale) / 2;
  const project = ([lon, lat]) => [offsetX + (lon * cosLatitude - minX) * scale, HEIGHT - offsetY - (lat - minY) * scale];

  const byCode = new Map(shapes.features.map(feature => [feature.properties.sigla, feature]));
  const counts = new Map(PROVINCE_ORDER.map(code => [code, 0]));
  for (const site of sites) counts.set(site.provinceCode, (counts.get(site.provinceCode) || 0) + 1);
  const ulss = [...new Set(sites.map(site => site.ulss))].sort((a, b) => a.localeCompare(b, 'it'));
  const ulssColor = new Map(ulss.map((name, index) => [name, ULSS_COLORS[index % ULSS_COLORS.length]]));

  container.innerHTML = `<div class="territory-head"><div><span class="territory-kicker">Esplora il territorio</span><h2>Province e sedi sulla stessa mappa</h2><p>Passa su un'area o su un punto. Seleziona una provincia per aggiornare anche QuickSight.</p></div><div class="territory-total"><strong>${number(sites.length)}</strong><span>sedi localizzate</span></div></div><div class="territory-body"><div class="territory-canvas"><svg class="territory-svg" viewBox="0 0 ${WIDTH} ${HEIGHT}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Mappa delle province del Veneto e delle sedi"><g class="territory-shapes"></g><g class="territory-points"></g></svg><div class="territory-tooltip" role="status" hidden></div><div class="territory-map-note">Confini ISTAT 2026 · sedi del campione BI</div></div><div class="territory-aside"><div class="territory-aside-head"><strong>Province</strong><button class="territory-all" type="button">Tutto il Veneto</button></div><div class="territory-provinces"></div><div class="territory-legend"><strong>Punti per ULSS</strong><div class="territory-ulss"></div></div><div class="territory-status" role="status" aria-live="polite"></div></div></div>`;
  const svg = container.querySelector('.territory-svg');
  const shapeGroup = container.querySelector('.territory-shapes');
  const pointGroup = container.querySelector('.territory-points');
  const tooltip = container.querySelector('.territory-tooltip');
  const canvas = container.querySelector('.territory-canvas');
  const status = container.querySelector('.territory-status');
  const provinceList = container.querySelector('.territory-provinces');
  provinceList.innerHTML = PROVINCE_ORDER.map(code => {
    const feature = byCode.get(code);
    return `<button type="button" class="territory-province" data-province="${code}"><span class="territory-province-code">${code}</span><span>${escapeHtml(feature.properties.provincia)}</span><strong>${number(counts.get(code))}</strong></button>`;
  }).join('');
  container.querySelector('.territory-ulss').innerHTML = ulss.map(name => `<span><i style="background:${ulssColor.get(name)}"></i>${escapeHtml(name)}</span>`).join('');

  for (const feature of shapes.features) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', geometryPath(feature.geometry, project));
    path.setAttribute('class', 'territory-area');
    path.setAttribute('data-province', feature.properties.sigla);
    path.setAttribute('tabindex', '0');
    path.setAttribute('role', 'button');
    path.setAttribute('aria-label', `${feature.properties.provincia}, ${number(counts.get(feature.properties.sigla))} sedi. Seleziona provincia.`);
    shapeGroup.append(path);
  }

  const duplicates = new Map();
  const fragment = document.createDocumentFragment();
  for (let index = 0; index < sites.length; index++) {
    const site = sites[index];
    const key = `${site.lon},${site.lat}`;
    const seen = duplicates.get(key) || 0;
    duplicates.set(key, seen + 1);
    const [baseX, baseY] = project([site.lon, site.lat]);
    const angle = seen * 2.399963;
    const spread = seen ? Math.min(7, 2.5 * Math.sqrt(seen)) : 0;
    const circle = document.createElementNS(SVG_NS, 'circle');
    circle.setAttribute('cx', (baseX + Math.cos(angle) * spread).toFixed(2));
    circle.setAttribute('cy', (baseY + Math.sin(angle) * spread).toFixed(2));
    circle.setAttribute('r', '2.5');
    circle.setAttribute('fill', ulssColor.get(site.ulss));
    circle.setAttribute('class', 'territory-point');
    circle.setAttribute('data-site-index', index);
    circle.setAttribute('data-province', site.provinceCode);
    fragment.append(circle);
  }
  pointGroup.append(fragment);

  let selected = 'TUTTE';
  const provinceBoxes = new Map([...shapeGroup.children].map(path => [path.dataset.province, path.getBBox()]));
  function setProvince(code) {
    selected = byCode.has(code) ? code : PROVINCE_ORDER.find(candidate => byCode.get(candidate).properties.provincia === code) || 'TUTTE';
    svg.setAttribute('viewBox', selected === 'TUTTE' ? `0 0 ${WIDTH} ${HEIGHT}` : paddedViewBox(provinceBoxes.get(selected)));
    for (const path of shapeGroup.children) path.classList.toggle('is-selected', path.dataset.province === selected);
    for (const point of pointGroup.children) point.classList.toggle('is-outside', selected !== 'TUTTE' && point.dataset.province !== selected);
    for (const button of provinceList.children) {
      const active = button.dataset.province === selected;
      button.classList.toggle('is-selected', active);
      button.setAttribute('aria-pressed', String(active));
    }
    container.querySelector('.territory-all').disabled = selected === 'TUTTE';
    status.textContent = selected === 'TUTTE' ? 'Tutte le province' : `${byCode.get(selected).properties.provincia}: ${number(counts.get(selected))} sedi`;
    tooltip.hidden = true;
  }
  async function chooseProvince(code) {
    if (code === selected) return;
    const previous = selected;
    setProvince(code);
    try { await onProvinceChange?.(code === 'TUTTE' ? 'TUTTE' : byCode.get(code).properties.provincia); }
    catch (error) { setProvince(previous); status.textContent = `Filtro QuickSight non aggiornato: ${error.message || 'riprova.'}`; }
  }
  function showTooltip(event, target) {
    const site = target.dataset.siteIndex === undefined ? null : sites[Number(target.dataset.siteIndex)];
    const feature = byCode.get(target.dataset.province);
    tooltip.innerHTML = site
      ? `<strong>${escapeHtml(site.name)}</strong><span>${escapeHtml(site.municipality)} · ${escapeHtml(feature.properties.provincia)}</span><small>${escapeHtml(site.ulss)}</small>`
      : `<strong>${escapeHtml(feature.properties.provincia)}</strong><span>${number(counts.get(target.dataset.province))} sedi nel campione</span><small>Clicca per filtrare il cruscotto</small>`;
    const box = canvas.getBoundingClientRect();
    tooltip.style.left = `${Math.max(8, Math.min(event.clientX - box.left + 12, box.width - 230))}px`;
    tooltip.style.top = `${Math.max(8, Math.min(event.clientY - box.top + 12, box.height - 98))}px`;
    tooltip.hidden = false;
  }
  svg.addEventListener('pointermove', event => {
    const target = event.target.closest?.('[data-site-index], .territory-area');
    if (target) showTooltip(event, target);
    else tooltip.hidden = true;
  });
  svg.addEventListener('pointerleave', () => { tooltip.hidden = true; });
  svg.addEventListener('click', event => {
    const target = event.target.closest?.('[data-site-index], .territory-area');
    if (target) chooseProvince(target.dataset.province);
  });
  svg.addEventListener('keydown', event => {
    if ((event.key === 'Enter' || event.key === ' ') && event.target.classList.contains('territory-area')) {
      event.preventDefault(); chooseProvince(event.target.dataset.province);
    }
  });
  provinceList.addEventListener('click', event => {
    const button = event.target.closest('button[data-province]');
    if (button) chooseProvince(button.dataset.province);
  });
  container.querySelector('.territory-all').addEventListener('click', () => chooseProvince('TUTTE'));
  setProvince(initialProvince);
  return { setProvince, getProvince: () => selected };
}
