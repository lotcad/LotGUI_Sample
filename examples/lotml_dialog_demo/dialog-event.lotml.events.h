#pragma once

#include "dialog-content.lotml.events.h"
#include "core/color.h"
#include "declarative/lotml.h"
#include "widgets/dialog.h"
#include "widgets/label.h"

#include <filesystem>
#include <fstream>
#include <iterator>
#include <string>
#include <utility>

namespace lotui::designer::layout_dialog_event {

template <typename Container>
::lotui::declarative::LoadedUi loadWrappedLayout(const std::filesystem::path& file,
    ::lotui::declarative::LoadOptions options) {
    using ::lotui::declarative::BuildContext;
    using ::lotui::declarative::LotmlElement;
    using ::lotui::declarative::LotmlError;
    using ::lotui::declarative::LotmlLoader;
    LotmlLoader loader;
    loader.registry().registerWidget({"LayoutContainer", true, {}},
        [](const LotmlElement& element, BuildContext& context) {
            if (element.children.size() != 1)
                throw LotmlError("Expected one root widget in the dialog demo layout");
            return std::make_unique<Container>(context.buildChild(element.children.front()));
        });

    std::ifstream input(file, std::ios::binary);
    if (!input) throw LotmlError("Cannot open LotML layout: " + file.u8string());
    std::string xml{std::istreambuf_iterator<char>(input), {}};
    if (xml.compare(0, 3, "\xEF\xBB\xBF") == 0) xml.erase(0, 3);
    const auto start = xml.find_first_not_of(" \t\r\n");
    if (start != std::string::npos && xml.compare(start, 6, "<?xml ") == 0) {
        const auto end = xml.find("?>", start);
        if (end == std::string::npos) throw LotmlError("Invalid XML declaration");
        xml.erase(start, end + 2 - start);
    }
    // Keep the .lotml file editable in Designer and supply the host in C++.
    return loader.loadString("<LayoutContainer>\n" + xml + "\n</LayoutContainer>",
        std::move(options));
}

inline void handle_showDialog_89224e6a22(
    DialogHost& host, const std::shared_ptr<const TextEngine>& textEngine,
    const std::filesystem::path& dialogFile) {
    ::lotui::declarative::LoadOptions dialogOptions;
    dialogOptions.textEngine = textEngine;
    layout_dialog_content::bindEvents(dialogOptions, host);
    auto loaded = loadWrappedLayout<Dialog>(dialogFile, std::move(dialogOptions));
    auto content = dynamic_cast<Dialog&>(loaded.tree().root()).takeContent();

    DialogStyle dialogStyle;
    dialogStyle.background = colorFromSrgb(0x23272E);
    dialogStyle.titleDivider = colorFromSrgb(0x3B414A);
    dialogStyle.cornerRadius = 8.0F;
    dialogStyle.contentPadding = {24.0F, 16.0F, 24.0F, 16.0F};
    auto dialog = std::make_unique<Dialog>(
        std::move(content), Size{365.0F, 170.0F}, dialogStyle);
    TextStyle text;
    text.fontFamilies = {"Noto Sans KR"};
    text.fontSize = 18.0F;
    text.weight = FontWeight::SemiBold;
    dialog->setTitle(std::make_unique<Label>(textEngine, "이벤트 대화상자", text));
    host.showModal(std::move(dialog));
}

// LotUI handler insertion point

inline void bindEvents(::lotui::declarative::LoadOptions& options, DialogHost*& host,
    const std::filesystem::path& dialogFile) {
    options.events.try_emplace("showDialog", [&host, text = options.textEngine, dialogFile] {
        if (host && !host->hasModal()) handle_showDialog_89224e6a22(*host, text, dialogFile);
    });
    // LotUI binding insertion point
}

} // namespace lotui::designer::layout_dialog_event
