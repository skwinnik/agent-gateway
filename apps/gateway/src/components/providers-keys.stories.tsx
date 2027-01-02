import { providerDialog } from "../catalog/provider-dialog";

export default { title: "Pages/Providers/Keys" };

export const AddKey = { name: "Add key", ...providerDialog("Add key to Studio") };

export const RotateKey = { name: "Rotate key", ...providerDialog("Edit key Work") };

export const RemovalConflict = { name: "Removal conflict", ...providerDialog("Remove key Work") };
