# LotGUI Designer for VS Code

Open a `.lotml` layout from Explorer with **LotGUI: Open Designer**, or use
**LotGUI: New LotML Layout** in the Command Palette. Try `examples/settings.lotml`
for form controls and `examples/ribbon.lotml` for a ribbon.

Use **New → 현재 디자인 복제** to save the current layout, including unsaved
changes, under a new `.lotml` filename and open it in Designer. Choose
**기본 디자인으로 시작** for a starter layout. A copy retains the event names
in LotML and uses your application's existing handlers when they are registered.

- Click a widget in the outline or on the canvas to edit its properties.
- Select a container and click a palette entry, or drag a widget from the
  palette onto a container. The outline and canvas both follow the LotML source.
- Use the property panel to reorder siblings or remove the selected widget.
  Save and undo with the usual VS Code shortcuts.
- Choose **C++**, **C#**, or **Python** in the designer toolbar. Double-click a
  widget to open its default event handler, or select **코드** beside an event
  in the property panel. The designer remembers the choice per layout.
- Open **LotML 소스** to edit the markup. The canvas refreshes when the source changes.

### Free positioning with Canvas

Open `examples/canvas.lotml` or add **Canvas (자유 배치)** to a layout. Drop a
Button from the palette onto the Canvas, then drag the control to move it.
Select a control and drag its bottom-right handle to resize it. The Designer
saves the result in LotML and undo reverts the entire drag. You can also drag the
bottom-right handle of a Canvas itself. Inside a Row or Column, dragging a
control changes its order along the layout axis. The resize handle sets matching
minimum and maximum sizes so flex and stretch honor the new size. Widget-owned
content, such as a Ribbon's tabs, follows its widget's sizing rules.
Edit `x`, `y` and the size in the property panel for exact values. Positions are
logical pixels from the Canvas's top-left corner. The Canvas clips overflow.

Use **Vulkan 미리보기** with an SDK that supports Canvas to see the native layout.
The Windows portable SDK in this checkout includes this support. Other SDKs
must be rebuilt with the updated LotML loader to open Canvas layouts.

The design canvas uses a layout approximation. **Vulkan 미리보기** opens the
current in-memory document, including unsaved changes, in the actual LotGUI
renderer at the selected window size. Double-clicking a widget in this window
closes the preview and opens the same event code in VS Code.

Click a color swatch in the properties panel to open the color picker, or type
a LotML hex value in the adjacent field. Button colors are listed together as
the normal, hovered and pressed background colors. Picking a color preserves
the alpha channel of an explicit `#RRGGBBAA` value.

## Connect event code to a C++ application

To open another layout without writing event code, select a Button, click
**열 화면 → .lotml 파일 선택…** and choose the target file. Try
`examples/linked-layout/main.lotml`. The button stores `openLayout` as a path
relative to the current file. A single click opens the target in a dialog in
Vulkan preview or when the application loads the main file with a DesktopSDK
that supports `openLayout`. Close the dialog with the title bar button or Esc.
Keep the files in the same relative locations when shipping the application.

If an event is unassigned, opening its code adds an event name to LotML and
creates a handler in a companion header such as `settings.lotml.events.h`.
Double-clicking a caption widget inside a Button or Checkbox also opens the
owning control's event when the caption has no event of its own.
Opening it again retains the handler body. The designer also looks up named
handlers and inline lambdas registered through common `LoadOptions::events`
expressions, including in a hand-written companion header. Adding a new
handler to an existing companion requires its handler and binding insertion markers.

With the VS Code C/C++ extension installed, opening C++ event code adds the
LotGUI SDK include directory to the trusted workspace's IntelliSense settings
when the SDK is present. Designer checks `sdk/include`, `include`, and
`.tools/sdk/include`, and keeps existing include paths and compile commands.
It opens generated `.lotml.events.h` files in C++ mode and restarts IntelliSense
for that header the first time it is opened in Designer, or after it adds an SDK
include path.

Include the companion header and call its `bindEvents` before loading the layout.
Use `examples/settings.lotml` and `examples/settings.lotml.events.h` as a pair.

```cpp
#include "settings.lotml.events.h"

// In the application, after setting up options.textEngine:
lotui::designer::layout_settings::bindEvents(options);
auto ui = loader.loadFile(layoutPath, std::move(options));
```

The preview uses placeholder callbacks so application code runs when the
layout is loaded by its C++ host.

## Connect event code to C# or Python

Open the corresponding `examples/language_bindings/<language>/screen.lotml`
in the designer and select the event language before double-clicking the
button. C# opens `screen.lotml.events.cs` and Python opens `screen_events.py`.
The sample hosts register these handlers and load the same LotML file.
Existing event names and handler bodies are retained when you reopen them.

Edit the handler, save, and run the app in designer mode to exercise the code.
Use `window.ShowDialog(title, message)` in C# or
`window.show_dialog(title, message)` in Python. See the
[Windows x64 binding samples](../../examples/language_bindings/README.md) for
the package requirements and run commands.

## Run the dialog event example

Open `examples/lotml_dialog_demo/dialog-event.lotml` in the designer and
double-click **대화상자 열기**. The C++ event opens in `dialog-event.lotml.events.h`.
Build and run `lotml_dialog_demo`, then click the button to open the modal
dialog. Its body is loaded from `examples/lotml_dialog_demo/dialog-content.lotml`
when the event runs. Open that file separately in Designer to edit the modal
body. Double-click its **확인** button to open the `closeDialog` handler in
`dialog-content.lotml.events.h`. The modal closes with **확인** or **Esc**.

```sh
cmake --build build --config Release --target lotml_dialog_demo
```

In LotGUI_Sample, the **LotGUI: run example (portable)** task also lists
`lotml_dialog_demo`.

## Install

The [LotGUI homepage](https://lotgui.github.io/#install-designer) provides a
VSIX with Vulkan preview built in for Windows x64. Install it, open a `.lotml`
file in Designer in a trusted workspace and click **Vulkan 미리보기**. The PC
needs a Vulkan-capable graphics driver.

From the LotGUI or LotGUI_Sample root, build and install the extension locally.
Python 3 and VS Code with the `code` command are required.

```sh
python tools/vscode-lotml-designer/package_vsix.py out
```

The VSIX can also be installed from the Extensions view using **Install from VSIX…**.
To include the Windows x64 preview when creating the VSIX, pass the directory
produced by the Windows portable build.

```sh
python tools/vscode-lotml-designer/package_vsix.py out --windows-preview out/portable
```

## Build the Vulkan preview

Build `lotml_preview` with Vulkan, FreeType, the example font and LotML enabled.
In LotGUI_Sample, configure against a DesktopSDK that exports
`LotUI::Declarative`, then build the same target.

```sh
cmake --build build --config Release --target lotml_preview
```

The Designer uses `lotgui.previewExecutable` when set, then the bundled preview
on Windows x64 if present, then the default workspace build directories. Native
preview is available in trusted workspaces. Relaunch it to see changes made
since the previous launch.

When the C++ LotML widget registry changes, regenerate the bundled descriptor
list with `lotml_preview --schema` and save its UTF-8 output as `schema.json`.
