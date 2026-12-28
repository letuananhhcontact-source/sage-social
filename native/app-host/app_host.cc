// Finds ordinary Windows apps (WhatsApp, Telegram, LINE) and their windows, and lets go of a window.
// Placing a window inside Sage Social stays in sage-native.
//
// Build: npm run build:app-host (MSVC only, no headers or packages to download: the few Node-API
// functions used here are looked up in the running program, which is Electron or Node).
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <appmodel.h>
#include <dwmapi.h>

#include <algorithm>
#include <string>
#include <vector>

struct napi_env__;
struct napi_value__;
struct napi_callback_info__;
typedef napi_env__* napi_env;
typedef napi_value__* napi_value;
typedef napi_callback_info__* napi_callback_info;
typedef napi_value(__cdecl* napi_callback)(napi_env, napi_callback_info);

namespace {

#define NODE_API(name, ...)                       \
  typedef int(__cdecl* name##_t)(__VA_ARGS__);    \
  name##_t name

NODE_API(napi_create_object, napi_env, napi_value*);
NODE_API(napi_create_array, napi_env, napi_value*);
NODE_API(napi_create_double, napi_env, double, napi_value*);
NODE_API(napi_create_string_utf16, napi_env, const char16_t*, size_t, napi_value*);
NODE_API(napi_get_boolean, napi_env, bool, napi_value*);
NODE_API(napi_get_null, napi_env, napi_value*);
NODE_API(napi_set_named_property, napi_env, napi_value, const char*, napi_value);
NODE_API(napi_set_element, napi_env, napi_value, uint32_t, napi_value);
NODE_API(napi_get_element, napi_env, napi_value, uint32_t, napi_value*);
NODE_API(napi_get_array_length, napi_env, napi_value, uint32_t*);
NODE_API(napi_get_value_uint32, napi_env, napi_value, uint32_t*);
NODE_API(napi_get_value_double, napi_env, napi_value, double*);
NODE_API(napi_get_value_string_utf16, napi_env, napi_value, char16_t*, size_t, size_t*);
NODE_API(napi_get_cb_info, napi_env, napi_callback_info, size_t*, napi_value*, napi_value*, void**);
NODE_API(napi_create_function, napi_env, const char*, size_t, napi_callback, void*, napi_value*);

bool LoadNodeApi() {
  HMODULE host = GetModuleHandleW(nullptr);
#define LOAD(name)                                                             \
  name = reinterpret_cast<name##_t>(GetProcAddress(host, #name));              \
  if (!name) return false
  LOAD(napi_create_object);
  LOAD(napi_create_array);
  LOAD(napi_create_double);
  LOAD(napi_create_string_utf16);
  LOAD(napi_get_boolean);
  LOAD(napi_get_null);
  LOAD(napi_set_named_property);
  LOAD(napi_set_element);
  LOAD(napi_get_element);
  LOAD(napi_get_array_length);
  LOAD(napi_get_value_uint32);
  LOAD(napi_get_value_double);
  LOAD(napi_get_value_string_utf16);
  LOAD(napi_get_cb_info);
  LOAD(napi_create_function);
#undef LOAD
  return true;
}

napi_value Null(napi_env env) {
  napi_value value = nullptr;
  napi_get_null(env, &value);
  return value;
}

napi_value Number(napi_env env, double number) {
  napi_value value = nullptr;
  napi_create_double(env, number, &value);
  return value;
}

napi_value Text(napi_env env, const std::wstring& text) {
  napi_value value = nullptr;
  napi_create_string_utf16(env, reinterpret_cast<const char16_t*>(text.c_str()), text.size(), &value);
  return value;
}

napi_value Bool(napi_env env, bool flag) {
  napi_value value = nullptr;
  napi_get_boolean(env, flag, &value);
  return value;
}

std::vector<napi_value> Arguments(napi_env env, napi_callback_info info, size_t wanted) {
  std::vector<napi_value> args(wanted, nullptr);
  size_t count = wanted;
  napi_get_cb_info(env, info, &count, args.data(), nullptr, nullptr);
  return args;  // Missing ones are filled with undefined by Node-API.
}

std::wstring ReadText(napi_env env, napi_value value) {
  size_t length = 0;
  if (!value || napi_get_value_string_utf16(env, value, nullptr, 0, &length) != 0) return L"";
  std::wstring text(length + 1, L'\0');
  napi_get_value_string_utf16(env, value, reinterpret_cast<char16_t*>(&text[0]), length + 1, &length);
  text.resize(length);
  return text;
}

struct Search {
  std::vector<uint32_t> pids;
  std::vector<HWND> found;
};

BOOL CALLBACK Collect(HWND window, LPARAM param) {
  Search* search = reinterpret_cast<Search*>(param);
  DWORD pid = 0;
  GetWindowThreadProcessId(window, &pid);
  if (std::find(search->pids.begin(), search->pids.end(), pid) != search->pids.end()) {
    search->found.push_back(window);
  }
  return TRUE;
}

/** listAppWindows(pids: number[]): every top-level window of these processes, front to back. */
napi_value ListAppWindows(napi_env env, napi_callback_info info) {
  auto args = Arguments(env, info, 1);
  Search search;
  uint32_t length = 0;
  if (napi_get_array_length(env, args[0], &length) == 0) {
    for (uint32_t i = 0; i < length; i++) {
      napi_value item = nullptr;
      uint32_t pid = 0;
      napi_get_element(env, args[0], i, &item);
      if (napi_get_value_uint32(env, item, &pid) == 0 && pid) search.pids.push_back(pid);
    }
  }
  if (!search.pids.empty()) EnumWindows(Collect, reinterpret_cast<LPARAM>(&search));

  napi_value list = nullptr;
  napi_create_array(env, &list);
  uint32_t index = 0;
  for (HWND window : search.found) {
    DWORD pid = 0;
    wchar_t class_name[256] = {};
    wchar_t title[512] = {};
    RECT rect = {};
    DWORD cloaked = 0;
    GetWindowThreadProcessId(window, &pid);
    GetClassNameW(window, class_name, 256);
    GetWindowTextW(window, title, 512);
    GetWindowRect(window, &rect);
    DwmGetWindowAttribute(window, DWMWA_CLOAKED, &cloaked, sizeof(cloaked));

    napi_value item = nullptr;
    napi_create_object(env, &item);
    napi_set_named_property(env, item, "hwnd",
                            Number(env, static_cast<double>(reinterpret_cast<uintptr_t>(window))));
    napi_set_named_property(env, item, "pid", Number(env, pid));
    napi_set_named_property(env, item, "className", Text(env, class_name));
    napi_set_named_property(env, item, "title", Text(env, title));
    napi_set_named_property(env, item, "width", Number(env, rect.right - rect.left));
    napi_set_named_property(env, item, "height", Number(env, rect.bottom - rect.top));
    napi_set_named_property(env, item, "visible",
                            Bool(env, IsWindowVisible(window) != FALSE && cloaked == 0));
    napi_set_named_property(env, item, "style",
                            Number(env, static_cast<double>(static_cast<uint32_t>(
                                            GetWindowLongPtrW(window, GWL_STYLE)))));
    napi_set_element(env, list, index++, item);
  }
  return list;
}

/** findStoreApp(packageFamily: string): the folder of an installed Store app, or null. */
napi_value FindStoreApp(napi_env env, napi_callback_info info) {
  auto args = Arguments(env, info, 1);
  std::wstring family = ReadText(env, args[0]);
  UINT32 count = 0;
  UINT32 chars = 0;
  if (family.empty() ||
      GetPackagesByPackageFamily(family.c_str(), &count, nullptr, &chars, nullptr) !=
          ERROR_INSUFFICIENT_BUFFER ||
      count == 0) {
    return Null(env);
  }
  std::vector<PWSTR> names(count);
  std::vector<wchar_t> buffer(chars);
  if (GetPackagesByPackageFamily(family.c_str(), &count, names.data(), &chars, buffer.data()) !=
          ERROR_SUCCESS ||
      count == 0) {
    return Null(env);
  }
  UINT32 length = 0;
  GetPackagePathByFullName(names[0], &length, nullptr);
  std::wstring path(length, L'\0');
  if (!length || GetPackagePathByFullName(names[0], &length, &path[0]) != ERROR_SUCCESS) {
    return Null(env);
  }
  path.resize(length - 1);
  return Text(env, path);
}

HWND ReadWindow(napi_env env, napi_callback_info info) {
  auto args = Arguments(env, info, 1);
  double number = 0;
  if (napi_get_value_double(env, args[0], &number) != 0) return nullptr;
  HWND window = reinterpret_cast<HWND>(static_cast<uintptr_t>(number));
  return IsWindow(window) ? window : nullptr;
}

/**
 * releaseAppWindow(hwnd): hides a window and gives it back to its app. Windows destroys owned
 * windows together with their owner, so this has to happen before Sage Social's window closes.
 */
napi_value ReleaseAppWindow(napi_env env, napi_callback_info info) {
  HWND window = ReadWindow(env, info);
  if (window) {
    ShowWindow(window, SW_HIDE);
    SetWindowLongPtrW(window, GWLP_HWNDPARENT, 0);
    LONG_PTR style = GetWindowLongPtrW(window, GWL_EXSTYLE);
    SetWindowLongPtrW(window, GWL_EXSTYLE,
                      (style & ~static_cast<LONG_PTR>(WS_EX_TOOLWINDOW)) | WS_EX_APPWINDOW);
  }
  return Bool(env, window != nullptr);
}

/** isForegroundWindow(hwnd): whether this is the window the user is working in. */
napi_value IsForegroundWindow(napi_env env, napi_callback_info info) {
  HWND window = ReadWindow(env, info);
  return Bool(env, window && GetForegroundWindow() == window);
}

void Export(napi_env env, napi_value exports, const char* name, napi_callback callback) {
  napi_value function = nullptr;
  napi_create_function(env, name, static_cast<size_t>(-1), callback, nullptr, &function);
  napi_set_named_property(env, exports, name, function);
}

}  // namespace

extern "C" __declspec(dllexport) int __cdecl node_api_module_get_api_version_v1() { return 8; }

extern "C" __declspec(dllexport) napi_value __cdecl napi_register_module_v1(napi_env env,
                                                                            napi_value exports) {
  if (!LoadNodeApi()) return exports;
  Export(env, exports, "listAppWindows", ListAppWindows);
  Export(env, exports, "findStoreApp", FindStoreApp);
  Export(env, exports, "releaseAppWindow", ReleaseAppWindow);
  Export(env, exports, "isForegroundWindow", IsForegroundWindow);
  return exports;
}
