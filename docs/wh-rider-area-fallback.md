# WH area fallback by rider

When CSV/zone geography still leaves a WH order without KV1–KV5, the user requested its rider's area. Match only the numeric `driver_id` to the fully paginated `riders.rider_code` directory, normalizing whitespace and leading zeroes. Use `riders.kv` only if membership is unambiguous and in KV1–KV5. A name match is never evidence of identity. Keep already known KV and all district/ward, status and timestamp fields unchanged.

The worker applies this after CSV geography. Migration `20261207073500_wh_rider_area_fallback.sql` applies the same rule inside the existing publisher so older producers do not reintroduce unresolved areas for known rider IDs. It retains the publisher's existing guards and changes only missing areas.

`node scripts/wh-rider-area-backfill.cjs <new-backup-directory>` backs up primary WH snapshots, archive payloads, the rider directory and publisher definition before mutation. It updates only unresolved areas by rider ID, checks every other order field is unchanged, then updates/read-verifies archive payloads. The 07 December run at `C:/code/sdd-wh-rider-area-20261207` resolved 16 unique shipments in primary snapshots and 15 occurrences in the archive, including all six shipments in the supplied screenshot. One historical shipment dated 16 October, `VN262236208278E`, remains unresolved because its stored driver ID is `0`.

A fresh source run `cb997479-9798-4f1f-b619-46dae92cfdba` succeeded with the new worker rule. The worker changes are tested for known-area preservation, numeric ID normalization, duplicate/conflicting profiles, invalid IDs and complete directory pagination. No geography is inferred from rider names.
