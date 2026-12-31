#include "dialog-event.lotml.events.h"
#include "examples/platform_probe/platform_event_bridge.h"
#include "platform/platform_backend.h"
#include "platform/runtime_paths.h"
#include "renderer/vulkan/vulkan_renderer.h"
#include "text/freetype/freetype_text_engine.h"

#include <chrono>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <stdexcept>
#include <string>
#include <thread>
#include <utility>
#include <vector>

namespace {

constexpr int minimumWidth = 520;
constexpr int minimumHeight = 440;

void saveFrame(const lotui::VulkanRenderer::CapturedFrame& frame, const std::filesystem::path& path) {
    std::ofstream out(path, std::ios::binary);
    if (!out || frame.rgba.empty()) throw std::runtime_error("Dialog capture failed");
    out << "P6\n" << frame.width << ' ' << frame.height << "\n255\n";
    for (std::size_t i = 0; i < frame.rgba.size(); i += 4)
        out.write(reinterpret_cast<const char*>(frame.rgba.data() + i), 3);
    if (!out) throw std::runtime_error("Cannot write dialog capture");
}

int run(const std::filesystem::path& capture) {
    using namespace lotui;
    const auto resources = executableDirectory() / "resources";
    auto platform = createPlatformBackend();
    auto window = platform->createWindow({
        "LotML Dialog Event Demo", 620, 460, true, minimumWidth, minimumHeight});
    window->show();
    VulkanRenderer renderer(*window);
    auto textEngine = std::make_shared<FreetypeTextEngine>(renderer,
        std::vector<FontSource>{{"Noto Sans KR", resources / "fonts" / "NotoSansKR-Regular.ttf"},
            {"sans-serif", resources / "fonts" / "NotoSansKR-Regular.ttf"}});

    DialogHost* host = nullptr;
    declarative::LoadOptions options;
    options.textEngine = textEngine;
    const auto layouts = resources / "layouts";
    designer::layout_dialog_event::bindEvents(options, host, layouts / "dialog-content.lotml");
    auto ui = designer::layout_dialog_event::loadWrappedLayout<DialogHost>(
        layouts / "dialog-event.lotml", std::move(options));
    host = &dynamic_cast<DialogHost&>(ui.tree().root());
    const auto layout = [](WidgetTree& tree, const WindowMetrics& metrics) {
        tree.layout({0.0F, 0.0F, static_cast<float>(metrics.width),
            static_cast<float>(metrics.height)});
    };
    layout(ui.tree(), window->metrics());
    std::vector<PaintCommand> commands;
    int frames = 0;
    while (true) {
        PlatformEvent event{};
        while (window->pollEvent(event)) {
            if (!example::dispatchPlatformEvent(event, ui.tree(), *window, layout))
                return 0;
        }
        commands.clear();
        if (!capture.empty() && frames++ == 6) {
            const Widget* button = ui.find("dialogButton");
            if (!button || !hasArea(button->bounds()) || host->hasModal())
                throw std::runtime_error("Dialog did not start closed with a visible button");
            const Rect bounds = button->bounds();
            const auto clickOpen = [&] {
                PlatformEvent click{};
                click.type = PlatformEventType::MouseButtonPressed;
                click.x = bounds.x + bounds.width * 0.5F;
                click.y = bounds.y + bounds.height * 0.5F;
                click.button = PointerButton::Primary;
                example::dispatchPlatformEvent(click, ui.tree(), *window, layout);
                click.type = PlatformEventType::MouseButtonReleased;
                example::dispatchPlatformEvent(click, ui.tree(), *window, layout);
            };
            clickOpen();
            if (!host->hasModal()) throw std::runtime_error("Button click did not open the dialog");
            const auto checkModalLayout = [&] {
                if (hasArea(intersect(button->bounds(), host->modal()->bounds())))
                    throw std::runtime_error("The dialog overlaps the launch button");
                commands.clear();
                ui.tree().paint(commands);
                for (const auto& command : commands) {
                    // The only textured commands in this sample are glyphs.
                    if (command.texture == invalidTextureId) continue;
                    constexpr float tolerance = 0.001F;
                    if (command.bounds.y < command.clip.y - tolerance ||
                        command.bounds.y + command.bounds.height >
                            command.clip.y + command.clip.height + tolerance)
                        throw std::runtime_error("A text glyph is clipped vertically");
                }
            };
            ui.tree().layout({0.0F, 0.0F, static_cast<float>(minimumWidth),
                static_cast<float>(minimumHeight)});
            checkModalLayout();
            layout(ui.tree(), window->metrics());
            checkModalLayout();
            saveFrame(renderer.drawFrameCaptured(commands), capture);
            ui.tree().moveFocus();
            ui.tree().keyPressed(KeyCode::Enter);
            ui.tree().keyReleased(KeyCode::Enter);
            if (host->hasModal()) throw std::runtime_error("LotML confirm button did not close the dialog");
            clickOpen();
            if (!host->hasModal()) throw std::runtime_error("Dialog did not reopen");
            PlatformEvent escape{};
            escape.type = PlatformEventType::KeyPressed;
            escape.key = KeyCode::Escape;
            example::dispatchPlatformEvent(escape, ui.tree(), *window, layout);
            if (host->hasModal()) throw std::runtime_error("Escape did not close the dialog");
            std::cout << "Dialog click and dismissal passed.\n";
            return 0;
        }
        ui.tree().paint(commands);
        renderer.drawFrame(commands);
        std::this_thread::sleep_for(std::chrono::milliseconds(8));
    }
}

} // namespace

#ifdef _WIN32
int wmain(int argc, wchar_t** argv) {
#else
int main(int argc, char** argv) {
#endif
    try {
        if (argc == 1) return run({});
        if (argc == 3 && std::filesystem::path(argv[1]) == "--capture") return run(argv[2]);
        std::cerr << "usage: lotml_dialog_demo [--capture image.ppm]\n";
        return 2;
    } catch (const std::exception& error) {
        std::cerr << "LotML dialog demo: " << error.what() << '\n';
        return 1;
    }
}
