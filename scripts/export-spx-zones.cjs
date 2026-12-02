const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { parseArgs } = require('node:util');
const XLSX = require('xlsx');

const root = path.resolve(__dirname, '..');
const headers = ['id', 'Tên hub', 'zone_id', 'zone_name', 'zone_geo_info', 'order_count_daily'];

function zoneWorkbook(zones, hubName) {
  const rows = zones.map((zone, index) => {
    if (!zone || !['number', 'string'].includes(typeof zone.id) || !String(zone.id).trim()) {
      throw Error(`Zone dòng ${index + 1} thiếu id hợp lệ.`);
    }
    const geo = typeof zone.zone_geo_info === 'string'
      ? zone.zone_geo_info : JSON.stringify(zone.zone_geo_info ?? null);
    const row = [
      zone.id,
      hubName,
      zone.zone_id ?? '',
      zone.zone_name ?? '',
      zone.zone_geo_info == null ? '' : geo,
      zone.order_count_daily ?? null,
    ];
    if (row.some(value => typeof value === 'string' && value.length > 32_767)) {
      throw Error(`Zone ${zone.id} có dữ liệu dài hơn giới hạn 32.767 ký tự của một ô Excel.`);
    }
    return row;
  });
  const sheet = XLSX.utils.aoa_to_sheet([headers, ...rows]);
  sheet['!cols'] = [15, 26, 21, 26, 55, 22].map(wch => ({ wch }));
  sheet['!autofilter'] = { ref: sheet['!ref'] };
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, 'Zones');
  return workbook;
}

async function fetchZones(stationZoneId, zoneStatus, layerId) {
  const worker = path.resolve(process.env.SPX_ZONE_WORKER_ROOT || (
    process.platform === 'win32' ? 'C:/code/sdd-web-data' : path.resolve(root, '..', 'sdd-web-data')
  ));
  const python = path.join(worker, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  await fs.access(python).catch(() => {
    throw Error('Không tìm thấy Python của SDD Web Data. Kiểm tra SPX_ZONE_WORKER_ROOT.');
  });
  const child = spawn(python, [
    '-B', '-X', 'utf8', '-c', "import runpy,sys; script=sys.argv.pop(1); runpy.run_path(script, run_name='__main__')",
    path.join(__dirname, 'fetch-spx-zones.py'), stationZoneId, zoneStatus, layerId,
  ], { cwd: worker, windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'] });
  const exited = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  });
  const chunks = [];
  child.stdout.on('data', chunk => chunks.push(chunk));
  if (await exited !== 0) throw Error('Tải dữ liệu zone SPX thất bại.');
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function main() {
  const { values } = parseArgs({ options: {
    'station-zone-id': { type: 'string', default: '213376' },
    'zone-status': { type: 'string', default: '0' },
    'layer-id': { type: 'string', default: '1' },
    help: { type: 'boolean', short: 'h' },
  } });
  if (values.help) {
    console.log('launch-spx-zones.cmd [--station-zone-id 213376] [--zone-status 0] [--layer-id 1]');
    return;
  }
  const { 'station-zone-id': stationZoneId, 'zone-status': zoneStatus, 'layer-id': layerId } = values;
  if (!/^[1-9]\d*$/.test(stationZoneId) || !/^\d+$/.test(zoneStatus) || !/^\d+$/.test(layerId)) {
    throw Error('station-zone-id phải là số nguyên dương. zone-status và layer-id phải là số nguyên không âm.');
  }
  console.log(`Đang tải zone SPX cho station_zone_id ${stationZoneId}...`);
  const { hubName, zones } = await fetchZones(stationZoneId, zoneStatus, layerId);
  const workbook = zoneWorkbook(zones, hubName);
  const outputDir = path.join(root, 'outputs', 'spx-zones');
  await fs.mkdir(outputDir, { recursive: true });
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const file = path.join(outputDir, `spx-zones-${stationZoneId}-${timestamp}.xlsx`);
  const tempFile = `${file}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(tempFile, XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx', compression: true }));
    await fs.rename(tempFile, file);
  } finally {
    await fs.rm(tempFile, { force: true });
  }
  console.log(`Đã xuất ${zones.length} zone của ${hubName}: ${file}`);
}

if (require.main === module) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { zoneWorkbook };
