import type { Metadata } from "next";
import { Suspense } from "react";
import { requireRole } from "@/lib/dal";
import { listClassesFor } from "@/lib/school/access";
import { listLinkableParents } from "@/lib/school/admin-school";
import { isoDay, schoolToday } from "@/lib/school/dates";
import { parseId } from "@/lib/school/validation";
import { AppShell, Card, PageHeader } from "../../../_components/app-shell";
import { BackLink, Loading } from "../../../_components/page-bits";
import { StudentForm } from "../student-forms";

export const metadata: Metadata = { title: "Add a student" };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default function NewStudentPage(props: Props) {
  return (
    <Suspense fallback={<Loading />}>
      <NewStudent {...props} />
    </Suspense>
  );
}

async function NewStudent({ searchParams }: Props) {
  const admin = await requireRole("ADMIN");
  const query = await searchParams;
  const [allClasses, parents] = await Promise.all([listClassesFor(admin), listLinkableParents(admin)]);
  const classes = allClasses.filter((item) => item.isActive);
  const today = isoDay(await schoolToday());
  // The class page links here with ?class=ID so the class is already chosen.
  const preselected = parseId(typeof query.class === "string" ? query.class : "");

  return (
    <AppShell role="ADMIN" current="/admin/students" wide>
      <BackLink href="/admin/students">All students</BackLink>
      <PageHeader title="Add a student" intro="Enter the student's details. Add the parent now if you have their name and phone." />
      <Card>
        <StudentForm classes={classes.map((item) => ({ id: item.id, name: item.name }))} parents={parents} today={today} preselectedClassId={preselected && classes.some((item) => item.id === preselected) ? preselected : undefined} />
      </Card>
    </AppShell>
  );
}
