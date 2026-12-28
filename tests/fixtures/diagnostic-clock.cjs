if (process.env.DIAGNOSTIC_TEST_ADVANCE_CLOCK === "1") {
  let ticks = 0;
  performance.now = () => (++ticks === 1 ? 0 : 5001);
}
