import { act, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import { PolygonIDVerifier } from "./PolygonIDVerifier";

const mockListeners = {};

jest.mock("socket.io-client", () => ({
  io: () => ({
    id: "session",
    on: (event, listener) => (mockListeners[event] = listener),
    close: () => {},
  }),
}));

// show the QR code's value as text
jest.mock("react-qr-code", () => ({ value }) => value);

const authRequest = JSON.stringify({ id: "session", body: { scope: [{}] } });
const originalFetch = global.fetch;

const emit = (status) =>
  act(() => mockListeners.session({ fn: "handleVerification", status }));

beforeEach(() => {
  global.fetch = async () => ({ text: async () => authRequest });
});

afterEach(() => {
  global.fetch = originalFetch;
});

async function openVerifier() {
  render(<PolygonIDVerifier localServerURL="http://localhost:8080" />);
  act(() => mockListeners.connect());
  fireEvent.click(await screen.findByText("Get Verified"));
  await screen.findByText(authRequest);
}

test("hides the QR code while verifying and after success", async () => {
  await openVerifier();
  emit("IN_PROGRESS");
  expect(screen.getByText("Authenticating...")).toBeInTheDocument();
  expect(screen.queryByText(authRequest)).not.toBeInTheDocument();

  emit("DONE");
  expect(screen.getByText(/Verified proof/)).toBeInTheDocument();
  expect(screen.queryByText("Authenticating...")).not.toBeInTheDocument();
  expect(screen.queryByText(authRequest)).not.toBeInTheDocument();
});

test("shows an error and keeps the QR code after a failed upload", async () => {
  await openVerifier();
  emit("IN_PROGRESS");
  emit("ERROR");
  expect(screen.getByText(/Error verifying VC/)).toBeInTheDocument();
  expect(screen.queryByText("Authenticating...")).not.toBeInTheDocument();
  expect(screen.getByText(authRequest)).toBeInTheDocument();
});

test("completes when a retry succeeds after failed uploads", async () => {
  await openVerifier();
  emit("IN_PROGRESS");
  emit("ERROR");
  emit("IN_PROGRESS");
  expect(screen.getByText("Authenticating...")).toBeInTheDocument();
  expect(screen.queryByText(/Error verifying VC/)).not.toBeInTheDocument();
  expect(screen.queryByText(authRequest)).not.toBeInTheDocument();

  emit("ERROR");
  expect(screen.getByText(authRequest)).toBeInTheDocument();

  emit("IN_PROGRESS");
  emit("DONE");
  expect(screen.getByText(/Verified proof/)).toBeInTheDocument();
  expect(screen.queryByText(/Error verifying VC/)).not.toBeInTheDocument();
  expect(screen.queryByText(authRequest)).not.toBeInTheDocument();
});

test("stays complete when an earlier upload fails after a successful retry", async () => {
  await openVerifier();
  emit("IN_PROGRESS");
  emit("IN_PROGRESS");
  emit("DONE");
  emit("ERROR");
  expect(screen.getByText(/Verified proof/)).toBeInTheDocument();
  expect(screen.queryByText(/Error verifying VC/)).not.toBeInTheDocument();
  expect(screen.queryByText(authRequest)).not.toBeInTheDocument();
});
