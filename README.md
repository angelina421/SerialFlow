<p align="center"><img src="public/serialflow.svg" width="76" alt="SerialFlow"></p>

<h1 align="center">SerialFlow</h1>

<p align="center"><strong>English</strong> · <a href="README.zh-CN.md">简体中文</a></p>

<p align="center">Serial and network debugging for Windows · Visual workflows · Real-time oscilloscope</p>

<p align="center">
  <a href="https://github.com/angelina421/SerialFlow/releases/download/v0.1.0/SerialFlow_0.1.0_x64-setup.exe"><strong>Download for Windows</strong></a> ·
  <a href="#features">Features</a> ·
  <a href="#screenshots">Screenshots</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#workflow-plugins">Workflow plugins</a> ·
  <a href="docs/user-guide.md">User guide (中文)</a>
</p>

## Download

**[Download SerialFlow v0.1.0 for Windows x64](https://github.com/angelina421/SerialFlow/releases/download/v0.1.0/SerialFlow_0.1.0_x64-setup.exe)** · [Release notes](https://github.com/angelina421/SerialFlow/releases/tag/v0.1.0)

Run the installer. It downloads WebView2 if needed. You can run SerialFlow without Node.js or Rust.

## Features

SerialFlow lets you inspect messages, extract measurements, and plot the results in one window. For example, if a device sends `Hot=30.5,Cold=21.5`, you can plot both readings alongside their difference using `delta = hot - cold`.

| Feature | What you can do |
| --- | --- |
| Connections | Open multiple serial ports, TCP clients, TCP servers, and UDP endpoints. Share one open port between RX and TX nodes. |
| Terminal | Switch between UTF-8 and HEX, filter RX and TX, send files, save the visible log, or record incoming bytes continuously. |
| Text and binary frames | Extract fields visually or with a regular expression. Define headers, trailers, data types, and byte order for binary frames. |
| Visual workflows | Route individual fields to calculations and plots. Match readings from different devices by timestamp or frame number. |
| Oscilloscope | Open multiple plots, set each channel’s color and Y scale, zoom and pan, and measure intervals with A/B cursors. |
| Offline testing | Try formulas with a signal generator or exchange messages through a built-in pair of virtual ports. |

## Screenshots

### Connections and terminal

VCOM1 sends `READ TEMP` and receives a manual reply from VCOM2. Orange TX labels mark requests and teal RX labels mark replies.

![Light theme terminal showing six temperature requests and replies](docs/images/terminal-en.png)

### Workflow and oscilloscope

The generator produces a sample every 20 ms. Extract parameters reads `temp`, and Plot displays the resulting 1 Hz sine wave.

![Light theme workflow with a signal generator, parameter extraction, and a live temperature plot](docs/images/workflow-en.png)

## Quick start

### Plot a signal without hardware

1. Open **Flow**. Remove **Serial RX** from the default canvas. Keep the connection between **Extract parameters** and **Plot**.
2. Drag **Signal generator** onto the canvas. Connect its `Temp` output to the input on the left of **Extract parameters**.
3. Click **Run workflow**, then **Plot 1** at the bottom. The signal should cycle between 20 and 30 once per second.
4. Scroll to zoom and drag to inspect earlier samples. Click **Resume** to return to live data.

### Try the virtual serial ports

1. Open **Connections**, select **VCOM1**, and click **Connect**. Click **Add connection** and connect **VCOM2**.
2. Send `READ TEMP` from VCOM1 with **Ctrl+Enter**. Switch to VCOM2 and check the RX entry.
3. Send `Temp=25.6` from VCOM2. Return to VCOM1 to see the reply. The virtual pair works within one running instance of SerialFlow.

### Connect a device

Select your COM port, check the settings, and click **Connect**. The defaults are **115200 baud, 8N1, no flow control**. In **Flow**, click the gear on **Serial RX** and select the open port. The default extraction rule reads lines such as `Temp=25.6`.

> Text sends append CRLF (`\r\n`) by default. HEX and file transfers preserve the original bytes. Before clicking **Run and send**, check the destination and avoid routing output back to the same input.

## Workflow plugins

Drag a plugin from the library onto the canvas. Right-click the node or click its gear to edit its settings. Connect an output dot on the right to an input dot on the left. One output can feed several nodes, so you can plot a raw measurement while using it in a formula.

| Built-in plugin | What it does | Example |
| --- | --- | --- |
| Serial RX | Reads bytes from an open endpoint. Add an instance for each device. | Serial RX → Extract parameters |
| Extract parameters | Parses text or HEX frames and gives each numeric field its own output. | Extract `hot` and `cold` from `Hot=30.5,Cold=21.5` |
| Calculate | Uses connected variables in a formula. The name before `=` labels the single output. | `delta = hot - cold` produces `9` |
| Plot | Displays channels by receive time or a shared key such as a frame number. | Connect `hot`, `cold`, and `delta` to one plot |
| Signal generator | Produces sine, square, triangle, and sawtooth waves, noise, or a constant. | Signal generator → Plot |
| Frame builder | Packs values into a text or binary frame. Set field order, types, byte order, header, and trailer. | Two signal generators → Frame builder → Serial TX |
| Command | Stores a UTF-8 or HEX command. Each click on **Send** emits it once. | Command → Serial TX to request `READ TEMP` |
| Serial TX | Writes to an open endpoint. It accepts several manual commands and one automatic stream. | Frame builder → Serial TX sends each new frame after **Run and send** |

### Import a plugin preset

Save the [millivolts-to-volts example](examples/plugins/millivolts.json) as a JSON file. In **Flow**, click **Import** and select the file. Drag **mV → V** from **Local** onto the canvas. Connect a numeric output named `ch1` to the preset and its output to **Plot**. An input of `1500` should plot as `1.5`.

Presets store built-in node settings locally. Each file can be up to 16 KiB. Supported nodes are Extract parameters, Calculate, Plot, Frame builder, and Signal generator. See the [preset format (中文)](docs/user-guide.md#本地插件库).

## Contributing

SerialFlow uses Tauri 2, Rust, React, and TypeScript. [Report an issue](https://github.com/angelina421/SerialFlow/issues) or read the [contributing guide (中文)](CONTRIBUTING.md) and [architecture notes (中文)](docs/architecture.md).

## Code signing policy

The v0.1.0 installer is unsigned. Read the [Code signing policy](docs/code-signing.md) and [privacy policy](docs/code-signing.md#privacy-policy).

## License

SerialFlow is available under the [MIT License](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md) for dependency information.
