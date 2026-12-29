// Shown on the next page after a successful change (the ?done= part of the address).
export const SCHOOL_DONE = {
  classCreated: "The class was created.",
  classRenamed: "The class name was saved.",
  classDeactivated: "The class was deactivated.",
  classReactivated: "The class was reactivated.",
  teacherAssigned: "The teacher was assigned.",
  teacherRemoved: "The teacher was removed from the class.",
  studentCreated: "The student was added.",
  studentUpdated: "The details were saved.",
  studentMoved: "The student was moved to the new class.",
  studentLeft: "The student was marked as left. The record and all links are kept.",
  studentReactivated: "The student is active again.",
  parentLinked: "The parent link was saved.",
  parentUnlinked: "The parent link was removed. That parent can no longer see this child.",
  lessonSaved: "The lesson was saved.",
  lessonVoided: "The lesson was voided. It stays in the history but no longer counts.",
  attendanceSaved: "The attendance was saved.",
  planDrafted: "The AI drafted a plan. Review it below: it has no effect until you approve it.",
  planEdited: "The plan item was changed.",
  planItemRemoved: "The plan item was removed.",
  planApproved: "The plan was approved.",
  planRejected: "The plan was rejected. You can draft a new one.",
} as const;

export type SchoolDoneKey = keyof typeof SCHOOL_DONE;
export const isSchoolDoneKey = (value: unknown): value is SchoolDoneKey => typeof value === "string" && Object.hasOwn(SCHOOL_DONE, value);
