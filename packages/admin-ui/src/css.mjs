export const css = `:root {
  --paper: #f4f1e9;
  --ink: #24292c;
  --rule: #c9c7bc;
  --accent: #253bc6;
  color-scheme: light;
  font-family: "Trebuchet MS", "DejaVu Sans", sans-serif;
  color: var(--ink);
  background: var(--paper);
  font-synthesis: none;
}
* {
  box-sizing: border-box;
}
body {
  margin: 0;
}
a {
  color: inherit;
}
.page {
  max-width: 1440px;
  margin: auto;
  padding: 0 5.5vw;
}
header,
footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 24px;
}
header {
  min-height: 100px;
  border-bottom: 1px solid var(--rule);
}
.wordmark {
  display: flex;
  align-items: center;
  gap: 12px;
  text-decoration: none;
  font-size: 14px;
  font-weight: 700;
}
.edition,
.eyebrow,
footer,
.art-note {
  font-family: "Courier New", monospace;
  font-size: 12px;
  line-height: 1.6;
}
.edition {
  text-transform: uppercase;
  letter-spacing: 0.06em;
}
.edition span {
  margin: 0 10px;
  color: #686a64;
}
.intro {
  display: grid;
  grid-template-columns: 1.15fr 1fr;
  gap: 40px;
  padding: 65px 0 70px;
}
.eyebrow {
  text-transform: uppercase;
  letter-spacing: 0.13em;
  margin: 0 0 24px;
  color: #51594d;
}
h1 {
  font-family: Georgia, "Times New Roman", serif;
  font-weight: 400;
  font-size: clamp(64px, 7.5vw, 108px);
  text-wrap: balance;
  letter-spacing: -0.065em;
  line-height: 0.96;
  margin: 0 0 28px;
}
.lead {
  text-wrap: balance;
  font-size: 22px;
  margin: 0 0 12px;
}
.description {
  max-width: 370px;
  color: #555b53;
  line-height: 1.65;
  font-size: 16px;
}
.text-link {
  display: inline-flex;
  gap: 32px;
  text-underline-offset: 7px;
  font-size: 14px;
  margin-top: 20px;
  padding: 6px 0;
}
.text-link span {
  font-size: 20px;
}
.art {
  position: relative;
  min-height: 410px;
  overflow: hidden;
  background:
    repeating-linear-gradient(0deg, transparent 0 23px, #24292c08 23px 24px),
    radial-gradient(ellipse at 30% 20%, #faf8f0, #e8e5da 75%);
  border-radius: 220px 220px 0 0;
  align-self: stretch;
}
.arch {
  position: absolute;
  width: 52%;
  height: 75%;
  bottom: 11%;
  border: 35px solid var(--accent);
  border-bottom: 0;
  border-radius: 160px 160px 0 0;
  animation: arch-reveal 650ms ease-out both;
}
.arch-back {
  left: 36%;
  transform: skewY(-10deg);
  border-color: #b7bfeb;
}
.arch-front {
  left: 17%;
  transform: skewY(10deg);
}
.threshold {
  position: absolute;
  left: 8%;
  right: 8%;
  bottom: 10%;
  height: 2px;
  background: var(--accent);
}
.art-note {
  position: absolute;
  bottom: 3%;
  left: 8%;
  color: #414b72;
}
.scope {
  display: grid;
  grid-template-columns: 1fr 2fr;
  gap: 35px;
  border-top: 1px solid var(--rule);
  padding: 38px 0 48px;
  scroll-margin-top: 24px;
}
h2 {
  font-family: Georgia, "Times New Roman", serif;
  font-weight: 400;
  font-size: 30px;
  letter-spacing: -0.025em;
  margin: 0 0 16px;
}
.scope p:not(.eyebrow) {
  max-width: 640px;
  line-height: 1.65;
  color: #555b53;
}
details {
  border-top: 1px solid var(--rule);
  margin-top: 25px;
  padding-top: 18px;
}
summary {
  cursor: pointer;
  font-size: 14px;
  padding: 5px 0;
}
footer {
  border-top: 1px solid var(--rule);
  padding: 24px 0;
  color: #51594d;
}
:focus-visible {
  outline: 3px solid var(--accent);
  outline-offset: 5px;
}
.skip {
  position: absolute;
  top: -80px;
  left: 20px;
  padding: 12px;
  background: var(--paper);
  z-index: 2;
}
.skip:focus {
  top: 12px;
}
@media (max-width: 640px) {
  .page {
    padding: 0 24px;
  }
  header {
    min-height: 84px;
  }
  .wordmark {
    font-size: 12px;
    gap: 8px;
  }
  .edition {
    font-size: 12px;
    white-space: nowrap;
    text-align: right;
  }
  .edition span {
    margin: 0 2px;
  }
  .intro {
    grid-template-columns: 1fr;
    padding: 40px 0;
    gap: 32px;
  }
  h1 {
    font-size: 64px;
  }
  .art {
    min-height: 290px;
  }
  .arch {
    border-width: 27px;
  }
  .scope {
    grid-template-columns: 1fr;
    gap: 0;
    padding: 28px 0;
  }
  h2 {
    text-wrap: balance;
    font-size: 28px;
  }
  footer {
    align-items: flex-start;
    font-size: 12px;
  }
  footer span:last-child {
    max-width: 150px;
    text-align: right;
  }
}

@keyframes arch-reveal {
  from {
    opacity: 0;
    clip-path: inset(100% 0 0);
  }
  to {
    opacity: 1;
    clip-path: inset(0);
  }
}
@media (prefers-reduced-motion: reduce) {
  .arch {
    animation: none;
  }
}
`;

// Only the protected resource includes these layout additions.
export const gatewayCss = `
.gateway .intro {
  grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr);
  padding: 40px 0;
}
.gateway .copy { min-width: 0; }
.gateway h1 { font-size: clamp(56px, 6vw, 86px); }
.gateway .eyebrow { margin-bottom: 16px; }
.gateway .description { margin: 12px 0 24px; }
.status-panel {
  border-top: 1px solid var(--rule);
  padding-top: 20px;
}
.status-panel h2 { font-size: 26px; margin-bottom: 16px; }
.status-panel dl { margin: 0; }
.status-panel dl > div { margin: 0 0 14px; }
.status-panel dt {
  font-size: 12px;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: #51594d;
  margin-bottom: 6px;
}
.status-panel dd {
  margin: 0;
  min-height: 1.5em;
  font-family: "Courier New", monospace;
  font-size: 16px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
#admin-message { min-height: 2.8em; margin: 12px 0; font-size: 14px; line-height: 1.4; }
#admin-refresh {
  font: inherit;
  font-size: 14px;
  font-weight: 700;
  color: var(--paper);
  background: var(--accent);
  border: 1px solid var(--accent);
  border-radius: 4px;
  padding: 12px 24px;
  min-height: 44px;
  cursor: pointer;
}
#admin-refresh:hover { background: #1d2e9c; }
@media (max-width: 640px) {
  .gateway .intro { grid-template-columns: minmax(0, 1fr); padding: 28px 0; gap: 28px; }
  .gateway h1 { font-size: 56px; margin-bottom: 20px; }
  .gateway .lead { font-size: 20px; }
  .gateway .description { margin-bottom: 20px; }
  .gateway .art { min-height: 240px; }
  .status-panel dd { font-size: 14px; }
}
`;
