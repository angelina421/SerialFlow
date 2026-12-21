// Select the project's Windows ABI for Tauri and the Cargo processes it launches.
if (process.platform === "win32") {
  process.env.RUSTUP_TOOLCHAIN = "stable-msvc";
}

await import("@tauri-apps/cli/tauri.js");
