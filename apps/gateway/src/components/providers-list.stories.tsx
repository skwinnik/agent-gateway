import { providerDialog } from "../catalog/provider-dialog";
import { catalog, studio } from "../catalog/providers";
import { page } from "../catalog/page";

export default { title: "Pages/Providers/List" };

const route = "#/providers";
const data = () => ({ responses: catalog() });

export const Populated = page({ route, data });

export const Empty = page({ route, data: () => ({ responses: catalog(true) }) });

export const MissingKey = {
  name: "Missing key",
  ...page({
    route,
    data: () => ({
      responses: {
        listProviders: () => ({ providers: [studio] }),
        listProviderKeys: () => ({ keys: [] }),
      },
    }),
  }),
};

export const AddProvider = { name: "Add provider", ...providerDialog("Add provider") };

export const MaskedHeaders = { name: "Masked headers", ...providerDialog("Edit provider Studio") };

export const RemoveProvider = {
  name: "Remove provider",
  ...providerDialog("Remove provider Studio"),
};
