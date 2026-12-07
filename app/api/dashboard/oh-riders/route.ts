import { getCurrentUserContext } from '@/lib/auth/current-user';
import { canViewPage } from '@/lib/auth/page-access';
import { canAccessPickupManagement } from '@/lib/auth/permissions';
import { vietnamDay } from '@/lib/data-sources/catalog';
import { shiftCalendarDay } from '@/lib/performance/calendar';
import { TtlCache } from '@/lib/cache/ttl-cache';
import { readDeliveryOhRiders,readPickupOhRiders } from '@/lib/dashboard/oh-riders-server';
import type { OhRiderRanking,OhRiderSource } from '@/lib/dashboard/oh-riders';
const cache = new TtlCache<OhRiderRanking>(300000,8);

export async function GET(request:Request) {
  const headers = {'Cache-Control':'private, no-store'};
  const context = await getCurrentUserContext();
  if (!context) return Response.json({error:'Chưa đăng nhập'},{status:401,headers});
  const {role,page_access,permissions} = context.profile;
  if (!canViewPage(role,page_access,'dashboard')) return Response.json({error:'Không có quyền xem Dashboard'},{status:403,headers});
  const to = vietnamDay(),from = shiftCalendarDay(to,-13);
  async function source(kind:'delivery'|'pickup',allowed:boolean,load:()=>Promise<OhRiderRanking>):Promise<OhRiderSource> {
    if (!allowed) return {data:null,error:'Bạn chưa có quyền xem nguồn OH này.'};
    try {
      const key = `${kind}:${from}:${to}`;
      if (request.headers.get('x-dashboard-refresh')==='1') cache.delete(key);
      return {data:(await cache.load(key,load)).value,error:null};
    } catch {
      return {data:null,error:'Chưa tải được số liệu OH. Thử làm mới Dashboard.'};
    }
  }
  const [delivery,pickup] = await Promise.all([
    source('delivery',role==='admin'||Boolean(permissions.manage_performance),()=>readDeliveryOhRiders(from,to)),
    source('pickup',canAccessPickupManagement(role,permissions),()=>readPickupOhRiders(from,to)),
  ]);
  return Response.json({from,to,delivery,pickup},{headers});
}
