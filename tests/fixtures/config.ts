/**
 * Shared test configuration & test data.
 * All values can be overridden via environment variables.
 */
export const CONFIG = {
  BACKEND_URL: process.env.TEST_BACKEND_URL || "http://localhost:3001",
  FRONTEND_URL: process.env.TEST_FRONTEND_URL || "http://localhost:3000",
  RPC_URL:
    process.env.TEST_RPC_URL ||
    "https://rpc.sepolia.org",
  CONTRACT_ADDRESS:
    process.env.NEXT_PUBLIC_CONTRACT_ADDRESS ||
    "0x48d889851394A378d2F42bC3b423315e547C02f4",
  TOKEN_ADDRESS:
    process.env.NEXT_PUBLIC_VRYF_TOKEN_ADDRESS ||
    "0x9E27880D8DbC7746fB3638F75a5FB743d1a85393",
  RELAYER_PRIVATE_KEY: process.env.TEST_RELAYER_PK || "",
  RELAYER_ADDRESS: process.env.TEST_RELAYER_ADDRESS || "",
  ADMIN: {
    email: "admin@vryfd.com",
    password: "admin123",
  },
  TEST_ATTENDEE: {
    email: `attendee-${Date.now()}@vryfd.test`,
    password: "Attendee123!",
    name: "Test Attendee",
  },
  TEST_ORGANIZER: {
    email: `organizer-${Date.now()}@vryfd.test`,
    password: "Organizer123!",
    name: "Test Organizer",
  },
};
