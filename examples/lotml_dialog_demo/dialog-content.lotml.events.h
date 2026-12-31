#pragma once

#include "declarative/lotml.h"
#include "widgets/dialog.h"

namespace lotui::designer::layout_dialog_content {

inline void handle_closeDialog_00e69fd5b5(DialogHost& host) {
    host.acceptModal();
}

// LotGUI handler insertion point

inline void bindEvents(::lotui::declarative::LoadOptions& options, DialogHost& host) {
    options.events.try_emplace("closeDialog", [&host] { handle_closeDialog_00e69fd5b5(host); });
    // LotGUI binding insertion point
}

} // namespace lotui::designer::layout_dialog_content
