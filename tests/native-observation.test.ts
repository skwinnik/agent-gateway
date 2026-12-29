import { registerNativeObservationAcceptance } from "./fixtures/native-observation-scenarios.ts";

registerNativeObservationAcceptance({
  entry: process.env.NATIVE_OBSERVATION_ENTRY,
  revision: process.env.NATIVE_OBSERVATION_REVISION,
  resourcesFile: process.env.NATIVE_OBSERVATION_RESOURCES,
});
