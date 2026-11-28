-- Close the seams between organizations.
--
-- Every earlier policy was written, and tested, as if each person belonged to one organization and
-- each row stayed in the organization it was created in. Neither holds, and e2e/security.test.ts
-- exercises each hole below against two organizations.

-- 1. Rows never move between organizations, and profiles never change hands.
--
-- UPDATE policies with no WITH CHECK re-apply USING to the new row, and for profiles USING is
-- `auth.uid() = personid`, which is still true after `set orgid = <any org>`. Combined with
-- protect_profile_privileges only guarding admin and supervisor, anyone could move their profile
-- into any organization, and an admin anywhere arrived as an admin. The app never changes orgid or
-- personid, so forbid it outright for end users. A null uid is the service role or a security
-- definer trigger (e.g. linking a new account to its profiles), which must stay free to do so.
create or replace function public.protect_ownership()
returns trigger
language plpgsql
security definer set search_path = ''
as $$
begin
  if (select auth.uid()) is not null and new.orgid is distinct from old.orgid then
    raise exception 'Rows cannot be moved to another organization.' using errcode = '42501';
  end if;
  return new;
end;
$$;

do $$
declare
  t text;
begin
  foreach t in array array['profiles', 'roles', 'teams', 'assignments', 'processes', 'hows', 'suggestions', 'comments']
  loop
    execute format('drop trigger if exists protect_ownership on public.%I', t);
    execute format(
      'create trigger protect_ownership before update on public.%I for each row execute function public.protect_ownership()',
      t
    );
  end loop;
end;
$$;

create or replace function public.protect_profile_privileges()
returns trigger
language plpgsql
security definer set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    return new;
  end if;
  -- Which account a profile belongs to is decided only by email. handle_new_profile links a new
  -- profile under the inserting admin's uid, so allow exactly that: an unlinked profile becoming
  -- linked to the account with its email. Nothing else may change hands.
  if new.personid is distinct from old.personid
     and not (
       old.personid is null
       and exists (
         select 1 from public.people
         where people.id = new.personid and lower(people.email) = lower(new.email)
       )
     )
  then
    raise exception 'A profile cannot be given to another account.' using errcode = '42501';
  end if;
  if (new.admin is distinct from old.admin or new.supervisor is distinct from old.supervisor)
     and not public.isadmin(old.orgid)
  then
    raise exception 'Only organization admins can change admin status or supervisor.'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

-- Changes and comments are attributed to their author; nobody re-attributes them afterward.
create or replace function public.protect_authorship()
returns trigger
language plpgsql
security definer set search_path = ''
as $$
begin
  if (select auth.uid()) is not null and new.who is distinct from old.who then
    raise exception 'The author cannot be changed.' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists protect_authorship on public.suggestions;
create trigger protect_authorship before update on public.suggestions
  for each row execute function public.protect_authorship();

drop trigger if exists protect_authorship on public.comments;
create trigger protect_authorship before update on public.comments
  for each row execute function public.protect_authorship();

-- 2. Assignments join a role and a profile of the same organization.
--
-- The insert check was only isAdmin(orgid), so an admin of one org could assign their profile to
-- another org's role, and the policies below that read assignments would then honor it.
alter policy "Admins can insert." on public.assignments
  to authenticated
  with check (
    isAdmin(orgid)
    and exists (select 1 from public.roles where roles.id = roleid and roles.orgid = assignments.orgid)
    and exists (select 1 from public.profiles where profiles.id = profileid and profiles.orgid = assignments.orgid)
  );

alter policy "Admins can update" on public.assignments
  to authenticated
  using (isAdmin(orgid))
  with check (
    isAdmin(orgid)
    and exists (select 1 from public.roles where roles.id = roleid and roles.orgid = assignments.orgid)
    and exists (select 1 from public.profiles where profiles.id = profileid and profiles.orgid = assignments.orgid)
  );

-- Inside `exists (select ... from assignments where ... getProfileID(orgid))`, a bare `orgid`
-- resolves to assignments.orgid, not to the row being checked. Qualify every one, so a role grants
-- rights only in the organization the row belongs to, even for assignments written before the
-- check above existed.
alter policy "Any admin, anyone in the organization if no one is accountable," on public.processes
  to authenticated using (
    isAdmin(processes.orgid)
    or (processes.accountable is null and isMember(processes.orgid))
    or exists (
      select 1 from public.assignments
      where assignments.roleid = processes.accountable
        and assignments.profileid = getProfileID(processes.orgid)
    )
    or exists (
      select 1 from public.hows
      where hows.processid = processes.id
        and exists (
          select 1 from public.assignments
          where assignments.profileid = getProfileID(processes.orgid)
            and assignments.roleid = any(hows.responsible)
        )
    )
  );

alter policy "Any admin, or any person in the org if no one is accountable, or anyone assigned to the accountable role, can delete a process." on public.processes
  to authenticated using (
    isAdmin(processes.orgid)
    or (processes.accountable is null and isMember(processes.orgid))
    or exists (
      select 1 from public.assignments
      where assignments.roleid = processes.accountable
        and assignments.profileid = getProfileID(processes.orgid)
    )
  );

alter policy "Hows are readable by every member of an organization and anyone if the organization is public." on public.hows
  to anon, authenticated using (
    visibility = 'public' or
    (visibility = 'org' and isMember(hows.orgid)) or
    (visibility = 'admin' and isAdmin(hows.orgid)) or
    (visibility = 'roles' and exists (
      select 1 from public.assignments
      where assignments.profileid = getProfileID(hows.orgid) and assignments.roleid = any(hows.authorized)
    ))
  );

alter policy "Suggestions can be viewed by anyone in the org, or anyone if public." on public.suggestions
  to anon, authenticated using (
    visibility = 'public' or
    (visibility = 'org' and isMember(suggestions.orgid)) or
    (visibility = 'admin' and isAdmin(suggestions.orgid)) or
    (visibility = 'roles' and exists (
      select 1 from public.assignments
      where assignments.profileid = getProfileID(suggestions.orgid) and assignments.roleid = any(suggestions.authorized)
    ))
  );

-- 3. A step belongs to the organization of its process.
--
-- isEditableHow(A, <B's process>) was true for any admin of A, and for any member of A when B's
-- process had no one accountable, so steps could be planted in another org's process.
create or replace function isEditableHow("_orgid" uuid, "_processid" uuid)
returns boolean
language sql
security definer set search_path = ''
as $$
    select
      exists (select 1 from public.processes where id = _processid and orgid = _orgid)
      and (
        public.isAdmin(_orgid)
        -- If no one is accountable, anyone in the org can update it.
        or ((select accountable from public.processes where id = _processid) is null and public.isMember(_orgid))
        -- If the person is accountable, they can update it.
        or exists (
          select 1 from public.assignments
          where public.assignments.roleid = (select accountable from public.processes where id = _processid)
            and public.assignments.profileid = public.getProfileID(_orgid)
        )
        -- If there is a how for this process that has any of this person's roles responsible, they can update it.
        or exists (
          select 1 from public.hows
          where hows.processid = _processid
            and exists (
              select 1 from public.assignments
              where public.assignments.profileid = public.getProfileID(_orgid)
                and public.assignments.roleid = any(public.hows.responsible)
            )
        )
      );
$$;

-- 4. Changes are suggested by signed-in people, as themselves, in orgs they can see.
--
-- The insert check was `true` for anon and authenticated alike: anyone could file a change in any
-- organization under anyone's name. Signed-in outsiders may still suggest changes to public orgs.
alter policy "Anyone can insert new suggestions." on public.suggestions rename to "Signed-in people can suggest changes as themselves.";
alter policy "Signed-in people can suggest changes as themselves." on public.suggestions
  to authenticated
  with check (
    who = (select auth.uid())
    and (isMember(orgid) or getVisibility(orgid) = 'public')
  );

-- 5. The lead check looked up `(select id from profiles where personid = auth.uid())`, the caller's
-- profile in every org, which raises "more than one row returned by a subquery" for anyone in more
-- than one organization and so blocked them from editing or deleting any change they didn't author.
-- `with check (true)` also let an author rewrite the row into anything; check the new row the same
-- way as the old one.
alter policy "suggestions update" on public.suggestions
  to authenticated
  using (isAdmin(orgid) or who = (select auth.uid()) or lead = getProfileID(orgid))
  with check (isAdmin(orgid) or who = (select auth.uid()) or lead = getProfileID(orgid));

alter policy "suggestions delete" on public.suggestions
  to authenticated
  using (isAdmin(orgid) or who = (select auth.uid()) or lead = getProfileID(orgid));

-- 6. Comments are written as yourself. add_comment is security definer and unaffected; this only
-- governs direct inserts, which could previously claim any author, and by anonymous callers.
alter policy "Anyone can insert comments if a member of the org, or if the org is public" on public.comments
  to authenticated
  with check (
    who = (select auth.uid())
    and (getVisibility(orgid) = 'public' or isMember(orgid))
  );

-- 7. Organizations are created only through create_org, which burns an invite.
--
-- A direct insert was open to anyone, anonymous included, bypassing invites entirely.
drop policy "Anyone can create organizations." on public.orgs;

-- create_org took the admin's uid as an argument and never compared it to the caller, so anyone
-- holding an invite could make someone else the admin, and anonymous callers could call it at all.
-- The invite was also checked and then claimed in two statements; claim it in one.
create or replace function public.create_org(adminname text, orgname text, invite uuid, uid uuid, email text)
 returns uuid
 language plpgsql
 security definer set search_path to ''
as $function$
declare
  orgid uuid;
  claimed uuid;
begin
  if (select auth.uid()) is null or uid is distinct from (select auth.uid()) then
    raise exception 'Organizations can only be created by the signed-in person, for themselves.'
      using errcode = '42501';
  end if;

  -- Claim the invite, if it's still unused. Nothing claimed means it was used or never existed.
  update public.invites set used = true, who = uid
    where id = invite and used = false
    returning id into claimed;
  if claimed is null then
    return null;
  end if;

  insert into public.orgs (name) values (orgName) returning id into orgid;
  insert into public.profiles (orgid, personid, name, email, admin) values (orgid, uid, adminName, email, true);
  return orgid;
end;
$function$;

revoke execute on function public.create_org(text, text, uuid, uuid, text) from anon, public;
grant execute on function public.create_org(text, text, uuid, uuid, text) to authenticated;

-- 8. People can't edit their own account record.
--
-- Profiles link to accounts by email. Letting a person set their account email to someone else's
-- address let them inherit any profile later added for that address. The app never writes to
-- people; accounts are created and kept by the on_auth_user_created trigger.
drop policy "People can update themselves." on public.people;
