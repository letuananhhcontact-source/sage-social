// Reads the notifications of chosen apps from Windows' notification centre, on a thread of its own.
#pragma once
#include <cstdint>
#include <string>
#include <vector>

struct ToastInfo {
  uint32_t id = 0;
  double created_at = 0;  // Milliseconds since 1970, as in JavaScript.
  std::wstring app_id;
  std::vector<std::wstring> lines;
  std::wstring picture;  // Where its picture is, as the app wrote it; empty without one.
};

/** Reports what these apps show from now on. Ids match from their start; false when not allowed. */
bool StartToastWatch(std::vector<std::wstring> app_ids);
/** What was shown since the last call. */
std::vector<ToastInfo> TakeToasts();
/** Whether Windows is in "do not disturb", which keeps ordinary notifications off the screen. */
bool IsDoNotDisturb();
/** Takes a notification off the screen and out of the notification centre. */
void DismissToast(uint32_t id);
