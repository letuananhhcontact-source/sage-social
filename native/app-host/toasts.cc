#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include "toasts.h"

#include <windows.h>

#pragma warning(push, 0)
#include <winrt/Windows.ApplicationModel.h>
#include <winrt/Windows.Data.Xml.Dom.h>
#include <winrt/Windows.Foundation.Collections.h>
#include <winrt/Windows.Foundation.Metadata.h>
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.UI.Notifications.Management.h>
#include <winrt/Windows.UI.Notifications.h>
#pragma warning(pop)

#include <mutex>
#include <set>
#include <thread>

namespace {

namespace wun = winrt::Windows::UI::Notifications;
using wun::Management::UserNotificationListener;
using wun::Management::UserNotificationListenerAccessStatus;

// Windows writes the time of an app's latest notification here, so nothing has to be read until
// something was really shown.
constexpr wchar_t kSettingsKey[] =
    L"Software\\Microsoft\\Windows\\CurrentVersion\\Notifications\\Settings";
constexpr DWORD kLookAnywayMs = 15000;
constexpr size_t kMostWaiting = 100;

// Lives as long as the process: the thread may still use it while the process ends.
struct Watch {
  std::mutex mutex;
  std::vector<std::wstring> app_ids;
  std::vector<ToastInfo> found;
  std::vector<uint32_t> dismiss;
  HANDLE wake = nullptr;
};
Watch* g_watch = nullptr;

double ToUnixMs(winrt::Windows::Foundation::DateTime time) {
  return static_cast<double>(
      std::chrono::duration_cast<std::chrono::milliseconds>(
          winrt::clock::to_sys(time).time_since_epoch())
          .count());
}

bool Wanted(const std::vector<std::wstring>& app_ids, const std::wstring& id) {
  for (const auto& wanted : app_ids) {
    if (id.compare(0, wanted.size(), wanted) == 0) return true;
  }
  return false;
}

/**
 * The listener leaves pictures out, but the notification centre still has the notification as the
 * app wrote it. It is recognized by its texts; `used` keeps two alike apart.
 */
std::wstring PictureOf(const ToastInfo& toast, std::set<std::wstring>& used) {
  try {
    const auto shown = wun::ToastNotificationManager::History().GetHistory(toast.app_id);
    for (const auto& item : shown) {
      const auto content = item ? item.Content() : nullptr;
      if (!content) continue;
      const auto texts = content.GetElementsByTagName(L"text");
      if (texts.Size() < toast.lines.size()) continue;
      bool same = true;
      for (uint32_t i = 0; same && i < toast.lines.size(); i++) {
        same = toast.lines[i] == std::wstring_view(texts.Item(i).InnerText());
      }
      if (!same) continue;
      auto image = content.SelectSingleNode(L"//image[@placement='appLogoOverride']");
      if (!image) image = content.SelectSingleNode(L"//image");
      const auto source = image ? image.Attributes().GetNamedItem(L"src") : nullptr;
      if (!source) return L"";
      std::wstring picture(source.InnerText());
      if (used.insert(picture).second) return picture;
    }
  } catch (const winrt::hresult_error&) {
    // Not every app lets others look.
  }
  return L"";
}

/** Texts are only read for the chosen apps. */
void Look(const UserNotificationListener& listener, std::set<uint32_t>& known, bool report) {
  std::set<uint32_t> present;
  std::vector<ToastInfo> fresh;
  std::set<std::wstring> pictures;
  for (const auto& item : listener.GetNotificationsAsync(wun::NotificationKinds::Toast).get()) {
    try {
      const uint32_t id = item.Id();
      present.insert(id);
      if (!report || known.count(id)) continue;
      ToastInfo toast;
      toast.id = id;
      toast.app_id = item.AppInfo().AppUserModelId();
      if (!Wanted(g_watch->app_ids, toast.app_id)) continue;
      toast.created_at = ToUnixMs(item.CreationTime());
      for (const auto& binding : item.Notification().Visual().Bindings()) {
        for (const auto& text : binding.GetTextElements()) {
          toast.lines.emplace_back(text.Text());
        }
        break;
      }
      toast.picture = PictureOf(toast, pictures);
      fresh.push_back(std::move(toast));
    } catch (const winrt::hresult_error&) {
      // Its app was removed, or it went away meanwhile.
    }
  }
  known = std::move(present);
  if (fresh.empty()) return;
  std::lock_guard<std::mutex> lock(g_watch->mutex);
  for (auto& toast : fresh) {
    if (g_watch->found.size() < kMostWaiting) g_watch->found.push_back(std::move(toast));
  }
}

void Dismiss(const UserNotificationListener& listener) {
  std::vector<uint32_t> ids;
  {
    std::lock_guard<std::mutex> lock(g_watch->mutex);
    ids.swap(g_watch->dismiss);
  }
  for (uint32_t id : ids) {
    try {
      listener.RemoveNotification(id);
    } catch (const winrt::hresult_error&) {
      // Already gone.
    }
  }
}

void Run(HANDLE ready, bool* allowed) {
  winrt::init_apartment();
  UserNotificationListener listener{nullptr};
  std::set<uint32_t> known;
  try {
    listener = UserNotificationListener::Current();
    auto access = listener.GetAccessStatus();
    if (access == UserNotificationListenerAccessStatus::Unspecified) {
      access = listener.RequestAccessAsync().get();
    }
    *allowed = access == UserNotificationListenerAccessStatus::Allowed;
  } catch (const winrt::hresult_error&) {
    *allowed = false;
  }
  const bool go_on = *allowed;
  SetEvent(ready);  // `allowed` belongs to the caller, which goes on from here.
  if (!go_on) return;

  HANDLE changed = CreateEventW(nullptr, FALSE, FALSE, nullptr);
  HKEY key = nullptr;
  RegOpenKeyExW(HKEY_CURRENT_USER, kSettingsKey, 0, KEY_NOTIFY, &key);
  bool first = true;
  for (;;) {
    if (key) {
      RegNotifyChangeKeyValue(key, TRUE, REG_NOTIFY_CHANGE_NAME | REG_NOTIFY_CHANGE_LAST_SET,
                              changed, TRUE);
    }
    try {
      Dismiss(listener);
      Look(listener, known, !first);
      first = false;
    } catch (const winrt::hresult_error&) {
      // Windows restarts its notification service now and then.
    }
    HANDLE events[] = {g_watch->wake, changed};
    WaitForMultipleObjects(2, events, FALSE, key ? kLookAnywayMs : 1000);
  }
}

}  // namespace

bool StartToastWatch(std::vector<std::wstring> app_ids) {
  if (g_watch) return true;
  auto* watch = new Watch;
  watch->app_ids = std::move(app_ids);
  watch->wake = CreateEventW(nullptr, FALSE, FALSE, nullptr);
  g_watch = watch;
  HANDLE ready = CreateEventW(nullptr, TRUE, FALSE, nullptr);
  bool allowed = false;
  std::thread(Run, ready, &allowed).detach();
  WaitForSingleObject(ready, INFINITE);
  CloseHandle(ready);
  if (!allowed) g_watch = nullptr;
  return allowed;
}

std::vector<ToastInfo> TakeToasts() {
  std::vector<ToastInfo> found;
  if (!g_watch) return found;
  std::lock_guard<std::mutex> lock(g_watch->mutex);
  found.swap(g_watch->found);
  return found;
}

bool IsDoNotDisturb() {
  try {
    // Windows 11 only; older versions have no way to ask.
    if (!winrt::Windows::Foundation::Metadata::ApiInformation::IsPropertyPresent(
            L"Windows.UI.Notifications.ToastNotificationManagerForUser", L"NotificationMode")) {
      return false;
    }
    return wun::ToastNotificationManager::GetDefault().NotificationMode() !=
           wun::ToastNotificationMode::Unrestricted;
  } catch (const winrt::hresult_error&) {
    return false;
  }
}

void DismissToast(uint32_t id) {
  if (!g_watch) return;
  {
    std::lock_guard<std::mutex> lock(g_watch->mutex);
    g_watch->dismiss.push_back(id);
  }
  SetEvent(g_watch->wake);
}
