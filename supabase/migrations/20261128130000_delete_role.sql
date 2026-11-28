-- Delete a role and every reference to it in one step.
--
-- Organization.deleteRole used to do this as separate requests under the caller's own permissions:
-- take the role off each step's responsible, consulted and informed lists, then delete the role.
-- Members may edit the steps of a process nobody is accountable for, but only admins may delete a
-- role, and RLS filters a refused delete rather than raising. So a member's attempt took the role
-- off those steps, then quietly left the role in place. It also never took the role off changes.
--
-- Here the permission is checked first and everything happens together, or not at all.
create or replace function public.delete_role(_roleid uuid)
returns void
language plpgsql
security definer set search_path = ''
as $$
declare
  _orgid uuid;
begin
  select orgid into _orgid from public.roles where id = _roleid;
  if _orgid is null or not public.isadmin(_orgid) then
    raise exception 'Only organization admins can delete a role.' using errcode = '42501';
  end if;

  update public.hows set
    responsible = array_remove(responsible, _roleid),
    consulted = array_remove(consulted, _roleid),
    informed = array_remove(informed, _roleid),
    authorized = array_remove(authorized, _roleid)
  where orgid = _orgid
    and _roleid = any(responsible || consulted || informed || authorized);

  update public.suggestions set
    roles = array_remove(roles, _roleid),
    authorized = array_remove(authorized, _roleid)
  where orgid = _orgid
    and _roleid = any(roles || authorized);

  -- Assignments cascade, and processes.accountable is set null, by their foreign keys.
  delete from public.roles where id = _roleid;
end;
$$;

revoke execute on function public.delete_role(uuid) from anon, public;
grant execute on function public.delete_role(uuid) to authenticated;
