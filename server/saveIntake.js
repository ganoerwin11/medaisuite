import { Question, sequelize } from "./db.js";

const toClient = (q) => ({
  id: q.id,
  code: q.code,
  section: q.section,
  prompt: q.prompt,
  type: q.type,
  required: q.required,
  options: q.options,
  showIf: q.showIf,
});

export async function readQuestions() {
  const rows = await Question.findAll({
    where: { active: true },
    order: [["sortOrder", "ASC"], ["id", "ASC"]],
  });
  return rows.map(toClient);
}

// Syncs the Question Setup page list to the database; removed questions are deactivated, not deleted.
export async function writeQuestions(items) {
  await sequelize.transaction(async (transaction) => {
    const existing = new Map((await Question.findAll({ transaction })).map((q) => [q.id, q]));
    const keep = new Set();
    for (const [index, item] of items.entries()) {
      const fields = {
        prompt: item.prompt,
        type: item.type || "text",
        required: Boolean(item.required),
        sortOrder: index + 1,
        active: true,
      };
      const row = existing.get(Number(item.id));
      if (row) {
        await row.update(
          {
            ...fields,
            code: row.code || item.code || `Q${row.id}`,
            section: item.section ?? row.section,
            options: item.options ?? row.options,
            showIf: item.showIf ?? row.showIf,
          },
          { transaction },
        );
        keep.add(row.id);
      } else {
        const created = await Question.create(
          {
            ...fields,
            code: item.code || null,
            section: item.section || null,
            options: item.options || null,
            showIf: item.showIf || null,
          },
          { transaction },
        );
        if (!created.code) {
          await created.update({ code: `Q${created.id}` }, { transaction });
        }
        keep.add(created.id);
      }
    }
    for (const [id, row] of existing) {
      if (!keep.has(id) && row.active) await row.update({ active: false }, { transaction });
    }
  });
  return readQuestions();
}
