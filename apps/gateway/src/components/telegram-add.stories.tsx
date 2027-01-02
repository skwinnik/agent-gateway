import { fireEvent, within } from "@testing-library/dom";
import { page } from "../catalog/page";
import { telegramScenario as data } from "../catalog/telegram";
import { managed } from "../catalog/telegram-management";
import { links } from "../navigation";

export default { title: "Pages/Telegram/Add bot" };

const route = links.telegram.href;

async function openAddMenu() {
  const view = within(document.body);
  fireEvent.keyDown(await view.findByRole("button", { name: "Add bot" }), { key: "Enter" });
  return within(await view.findByRole("menu"));
}

async function openCreation() {
  const view = within(document.body);
  (await openAddMenu()).getByRole("menuitem", { name: "Create managed bot" }).click();
  await view.findByLabelText("Bot name");
}

export const Menu = {
  name: "Menu without a manager",
  ...page({
    route,
    data: () => managed("manual"),
    async prepare() {
      const menu = await openAddMenu();
      await menu.findByText(/Requires a ready manager/);
    },
  }),
};

export const ReadyManagerMenu = {
  name: "Menu with a ready manager",
  ...page({
    route,
    data: () => managed("ready"),
    async prepare() {
      const menu = await openAddMenu();
      await menu.findByRole("menuitem", { name: "Create managed bot" });
    },
  }),
};

export const ByToken = {
  name: "Add by token",
  ...page({
    route,
    data,
    async prepare() {
      const view = within(document.body);
      (await openAddMenu()).getByRole("menuitem", { name: "Add by token" }).click();
      await view.findByLabelText("Bot token");
    },
  }),
};

export const CreateManagedBot = {
  name: "Create managed bot",
  ...page({
    route,
    data: () => managed("ready"),
    prepare: openCreation,
  }),
};

export const CreationLink = {
  name: "Creation link",
  ...page({
    route,
    data: () => managed("ready"),
    async prepare() {
      await openCreation();
      const view = within(document.body);
      fireEvent.change(view.getByLabelText("Bot name"), { target: { value: "Developer" } });
      fireEvent.change(view.getByLabelText("Bot username"), { target: { value: "developer_bot" } });
      view.getByRole("button", { name: "Get creation link" }).click();
      await view.findByText("Open creation form in Telegram");
    },
  }),
};
