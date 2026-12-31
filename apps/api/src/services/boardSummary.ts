import { describeField, fieldsOf, type Workspace, WorkItemTypeSchema } from "@hybrid-pm/shared";

/** A project as compact data for a model: the board by column, and the plan its items refer to. */
export function describeBoard({ project, members, workItems, sprints, releaseTrains, tasks, milestones, scheduleWarnings }: Workspace) {
  const names = new Map(members.map((m) => [m.id, m.name]));
  return {
    project: { code: project.code, name: project.name, description: project.description },
    extraFieldsByType: Object.fromEntries(WorkItemTypeSchema.options.flatMap((type) => {
      const fields = fieldsOf(project.workflow, type);
      return fields.length > 0 ? [[type, fields.map(describeField)]] : [];
    })),
    columns: project.workflow.columns.map((column) => ({
      ...column,
      items: workItems.filter((w) => w.status === column.key).map((w) => ({
        code: w.code, type: w.type, title: w.title, parent: w.parentCode, sprint: w.sprintCode, releaseTrain: w.releaseTrainCode,
        storyPoints: w.storyPoints, assignee: names.get(w.assigneeMemberId ?? "") ?? null, start: w.derivedStartDate, due: w.derivedDueDate,
      })),
    })),
    sprints: sprints.map(({ code, name, startDate, endDate, capacityPoints, releaseTrainCode }) => ({
      code, name, startDate, endDate, capacityPoints, releaseTrain: releaseTrainCode,
    })),
    releaseTrains: releaseTrains.map(({ code, name, customerValueObjective }) => ({ code, name, customerValueObjective })),
    waterfallTasks: tasks.map(({ code, name, plannedStart, plannedEnd }) => ({ code, name, plannedStart, plannedEnd })),
    milestones: milestones.map(({ code, name, plannedDate, derivedCompletionDate, isPaidDeliverable }) => ({
      code, name, plannedDate, expectedDate: derivedCompletionDate, isPaidDeliverable,
    })),
    scheduleWarnings: scheduleWarnings.map((w) => w.message),
  };
}
