const assert = require('node:assert/strict');
const { test } = require('node:test');
const XLSX = require('xlsx');
const { zoneWorkbook } = require('../scripts/export-spx-zones.cjs');

test('exports zone geometry as JSON and labels each row with the hub used for the fetch', () => {
  const geometry = { type: 'Polygon', coordinates: [[[106.72, 10.78], [106.73, 10.79]]] };
  const workbook = zoneWorkbook([
    { id: 27813859, station_name: '', zone_id: 'Z2.02.AK.01', zone_name: 'Zone A',
      zone_geo_info: geometry, order_count_daily: 0 },
    { id: 27813860, station_name: 'Hub SPX', zone_id: 'Z2.02.AK.02', zone_name: 'Zone B',
      zone_geo_info: null, order_count_daily: 12 },
  ], 'Hub đang fetch');
  const saved = XLSX.read(XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }));
  const sheet = saved.Sheets.Zones;
  assert.deepEqual(XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' }), [
    ['id', 'Tên hub', 'zone_id', 'zone_name', 'zone_geo_info', 'order_count_daily'],
    [27813859, 'Hub đang fetch', 'Z2.02.AK.01', 'Zone A', JSON.stringify(geometry), 0],
    [27813860, 'Hub đang fetch', 'Z2.02.AK.02', 'Zone B', '', 12],
  ]);
  assert.deepEqual(sheet['!autofilter'], { ref: 'A1:F3' });
});
