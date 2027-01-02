import { within } from "@testing-library/dom";
import { page } from "./page";
import { catalog } from "./providers";

type Action =
  | "Add provider"
  | "Edit provider Studio"
  | "Remove provider Studio"
  | "Add key to Studio"
  | "Edit key Work"
  | "Remove key Work";

export function providerDialog(name: Action) {
  const conflict = name === "Remove key Work";
  return page({
    route: "#/providers",
    data: () => ({ responses: catalog() }),
    async prepare() {
      const view = within(document.body);
      (await view.findByRole("button", { name })).click();
      const dialog = within(await view.findByRole("dialog"));
      if (name === "Add provider" || name === "Edit provider Studio") {
        const add = await dialog.findByRole("button", { name: "Add header" });
        const rows = dialog.queryAllByRole("button", { name: /^Remove header / });
        if (
          rows.some((row) => !(row.compareDocumentPosition(add) & Node.DOCUMENT_POSITION_FOLLOWING))
        ) {
          throw Error("Add header must follow the header fields.");
        }
      }
      if (conflict) {
        dialog.getByText("Remove key").click();
        await dialog.findByRole("alert");
      }
    },
  });
}
