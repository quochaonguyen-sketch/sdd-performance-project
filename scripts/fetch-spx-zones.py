import json
import sys

import requests

from sdd_data.clients import AuthenticationError, SpxClient
from sdd_data.config import Settings


SPX_URL = "https://spx.shopee.vn"


def get_data(session, path, params):
    response = session.get(SPX_URL + path, params=params, timeout=(10, 30), allow_redirects=False)
    if response.status_code in (401, 403) or 300 <= response.status_code < 400:
        raise AuthenticationError("Kiểm tra phiên đăng nhập và quyền SPX.")
    if response.status_code != 200:
        raise RuntimeError(f"SPX trả HTTP {response.status_code}.")
    try:
        body = response.json()
    except ValueError:
        raise RuntimeError("SPX trả dữ liệu không phải JSON.") from None
    if not isinstance(body, dict) or body.get("retcode") not in (0, "0"):
        code = body.get("retcode") if isinstance(body, dict) else None
        raise RuntimeError(f"SPX báo lỗi{f' ({code})' if isinstance(code, int) else ''}.")
    data = body.get("data")
    if not isinstance(data, dict):
        raise RuntimeError("Phản hồi SPX thiếu data.")
    return data


def current_hub_name(session):
    page_size = 500
    for page in range(1, 51):
        data = get_data(session, "/api/admin/basicserver/current_user/station_list/", {
            "count": page_size, "pageno": page, "status_list": 0,
        })
        current_id = data.get("current_station_id")
        stations = data.get("list") or data.get("station_list") or []
        if not current_id or not isinstance(stations, list):
            break
        for station in stations:
            if isinstance(station, dict) and str(station.get("id", station.get("station_id"))) == str(current_id):
                name = station.get("station_name") or station.get("name")
                if isinstance(name, str) and name.strip():
                    return name.strip()
        if len(stations) < page_size:
            break
    raise RuntimeError("Không xác định được tên hub hiện tại của phiên SPX.")


def fetch_zones(station_zone_id, zone_status, layer_id):
    client = SpxClient(Settings.load())
    try:
        session = client.session()
        hub_name = current_hub_name(session)
        data = get_data(session, "/api/spx/smartsorting/zone/customized_zone/geo/list", {
            "station_zone_id": station_zone_id, "zone_status": zone_status, "layer_id": layer_id,
        })
        if not isinstance(data.get("list"), list):
            raise RuntimeError("Phản hồi SPX thiếu data.list.")
        rows = data["list"]
        # The geo endpoint can return a populated list with total/count/pageno all zero.
        if int(data.get("total") or 0) > len(rows):
            raise RuntimeError("SPX trả danh sách zone chưa đủ theo total.")
        return {"hubName": hub_name, "zones": rows}
    finally:
        client.close()


if __name__ == "__main__":
    try:
        print(json.dumps(fetch_zones(*sys.argv[1:])))
    except requests.RequestException:
        sys.exit("Không kết nối được API zone SPX.")
    except (RuntimeError, ValueError) as error:
        sys.exit(str(error))
