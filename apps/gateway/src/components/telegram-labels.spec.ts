import { expect, test } from "vite-plus/test";
import { directoryLabels } from "./telegram-labels";

test("uses group-local topic names and readable labels for unnamed Telegram entries", () => {
  const labels = directoryLabels({
    users: [
      { userId: "124", name: null },
      { userId: "625", name: "625" },
    ],
    groups: [
      { chatId: "-52", name: "Team", topics: [{ topicId: "23", name: "Builds" }] },
      { chatId: "-81", name: "Team", topics: [{ topicId: "23", name: "Design" }] },
    ],
  });
  expect(labels.options("user")).toEqual([
    { value: "124", label: "Unnamed user (1)" },
    { value: "625", label: "Unnamed user (2)" },
  ]);
  expect(labels.group("-81")).toBe("Team (2)");
  expect(labels.options("topic", "-52")).toEqual([{ value: "23", label: "Builds" }]);
  expect(labels.topic("-81", "23")).toBe("Design");
});

test("keeps missing assignments distinct without importing them into the directory", () => {
  const labels = directoryLabels(undefined, [
    {
      kind: "topic",
      chatId: "-91",
      topicId: "44",
      ownerId: "owner",
      enabled: true,
      audience: { kind: "selected", users: ["558", "646"] },
    },
  ]);
  expect(labels.user("558")).toBe("Unknown user (1)");
  expect(labels.user("646")).toBe("Unknown user (2)");
  expect(labels.topic("-91", "44")).toBe("Unknown topic");
  expect(labels.options("user")).toEqual([]);
  expect(labels.options("group")).toEqual([]);
  expect(labels.options("topic", "-91")).toEqual([]);
});
