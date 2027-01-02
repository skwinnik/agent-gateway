import { fireEvent, within } from "@testing-library/dom";
import { page } from "./catalog/page";
import { daemonFixtures, runtimeFixtures } from "./catalog/fixtures";

export default { title: "Pages/Daemons/List" };

function data() {
  const { online, pending, offline } = daemonFixtures();
  return { daemons: [online, pending, offline], runtimes: runtimeFixtures() };
}

async function openForm() {
  const view = within(document.body);
  (await view.findByRole("button", { name: "Add daemon" })).click();
  await view.findByLabelText("Daemon name");
}

export const Populated = page({ data });

export const Empty = page({ data: () => ({}) });

export const AddDaemon = { name: "Add daemon", ...page({ data, prepare: openForm }) };

export const WaitingForConnection = {
  name: "Waiting for connection",
  ...page({
    data,
    async prepare() {
      await openForm();
      const view = within(document.body);
      fireEvent.change(view.getByLabelText("Daemon name"), { target: { value: "Design Studio" } });
      view.getByRole("button", { name: "Create daemon" }).click();
      await view.findByLabelText("Connection command");
    },
  }),
};

export const DeleteConfirmation = {
  name: "Delete confirmation",
  ...page({
    data,
    async prepare() {
      const view = within(document.body);
      (await view.findAllByRole("button", { name: "Delete daemon" }))[0].click();
      await view.findByRole("dialog");
    },
  }),
};

export const Loading = page({ data, backend: "Connecting" });

export const InitialFailure = {
  name: "Initial failure",
  ...page({ data, backend: "Disconnected" }),
};

export const ConnectionInterrupted = {
  name: "Connection interrupted",
  ...page({
    data,
    backend: "Disconnected",
    async prepare() {
      await within(document.body).findByRole("table", { name: "Daemons" });
    },
  }),
};
