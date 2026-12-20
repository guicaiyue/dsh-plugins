//
//  DshSystemModule.m
//  DshApp
//
//  iOS 最小原生桥实现 / 降级说明：
//  - 通知：本地通知渠道无系统概念（createChannel 为空操作），权限查询/请求、发送/取消可用；
//  - 文件分享：UIActivityViewController；保存到应用 Documents/Downloads；
//  - 接收分享：读取 SceneDelegate 写入 UserDefaults 的「用其他应用打开」文件队列；
//  - 保活：iOS 不允许常驻前台服务，startKeepAlive 返回 NO 降级；
//  - 桌面小组件：未引入 WidgetKit 扩展，update/getData/refresh 降级；
//  - OTA：iOS 不支持 APK 安装，downloadApk/verifyApk/installApk 拒绝 E_UNSUPPORTED。
//

#import <Foundation/Foundation.h>
#import <React/RCTBridgeModule.h>
#import <React/RCTEventEmitter.h>
#import <React/RCTUtils.h>
#import <UIKit/UIKit.h>
#import <UserNotifications/UserNotifications.h>

static NSString *const kDshPendingSharedFilesKey = @"dsh_pending_shared_files";

@interface DshSystemModule : RCTEventEmitter <RCTBridgeModule>
@end

@implementation DshSystemModule {
  NSInteger _nextNotificationId;
}

RCT_EXPORT_MODULE(DshSystem);

+ (BOOL)requiresMainQueueSetup
{
  return NO;
}

- (instancetype)init
{
  if (self = [super init]) {
    _nextNotificationId = 1000;
  }
  return self;
}

- (dispatch_queue_t)methodQueue
{
  return dispatch_get_main_queue();
}

- (NSArray<NSString *> *)supportedEvents
{
  return @[ @"DshNotificationOpened", @"DshShareReceived", @"DshDownloadProgress", @"DshOtaProgress" ];
}

- (void)startObserving
{
}

- (void)stopObserving
{
}

- (NSString *)notificationStateFromSettings:(UNNotificationSettings *)settings
{
  switch (settings.authorizationStatus) {
    case UNAuthorizationStatusAuthorized:
    case UNAuthorizationStatusProvisional:
    case UNAuthorizationStatusEphemeral:
      return @"granted";
    case UNAuthorizationStatusDenied:
      return @"denied";
    case UNAuthorizationStatusNotDetermined:
      return @"prompt";
    default:
      return @"unavailable";
  }
}

#pragma mark - 通知

RCT_EXPORT_METHOD(createChannel
                  : (NSDictionary *)options resolve
                  : (RCTPromiseResolveBlock)resolve reject
                  : (RCTPromiseRejectBlock)reject)
{
  resolve(@YES);
}

RCT_EXPORT_METHOD(getNotificationPermissionStatus
                  : (RCTPromiseResolveBlock)resolve rejecter
                  : (RCTPromiseRejectBlock)reject)
{
  [[UNUserNotificationCenter currentNotificationCenter]
      getNotificationSettingsWithCompletionHandler:^(UNNotificationSettings *_Nonnull settings) {
        resolve([self notificationStateFromSettings:settings]);
      }];
}

RCT_EXPORT_METHOD(requestNotificationPermission
                  : (RCTPromiseResolveBlock)resolve rejecter
                  : (RCTPromiseRejectBlock)reject)
{
  UNAuthorizationOptions options =
      UNAuthorizationOptionAlert | UNAuthorizationOptionSound | UNAuthorizationOptionBadge;
  [[UNUserNotificationCenter currentNotificationCenter]
      requestAuthorizationWithOptions:options
                    completionHandler:^(BOOL granted, NSError *_Nullable error) {
                      if (!granted && error != nil) {
                        reject(@"E_NOTIFICATION", error.localizedDescription ?: @"请求通知权限失败", error);
                        return;
                      }
                      resolve(granted ? @"granted" : @"denied");
                    }];
}

RCT_EXPORT_METHOD(showNotification
                  : (NSDictionary *)options resolve
                  : (RCTPromiseResolveBlock)resolve reject
                  : (RCTPromiseRejectBlock)reject)
{
  NSString *title = [options[@"title"] isKindOfClass:[NSString class]] ? options[@"title"] : nil;
  if (title.length == 0) {
    reject(@"E_INVALID", @"通知标题不能为空", nil);
    return;
  }
  NSNumber *providedId = [options[@"id"] isKindOfClass:[NSNumber class]] ? options[@"id"] : nil;
  NSInteger notificationId = providedId != nil ? providedId.integerValue : ++_nextNotificationId;

  UNMutableNotificationContent *content = [[UNMutableNotificationContent alloc] init];
  content.title = title;
  NSString *body = [options[@"body"] isKindOfClass:[NSString class]] ? options[@"body"] : nil;
  if (body.length > 0) {
    content.body = body;
  }
  NSDictionary *data = [options[@"data"] isKindOfClass:[NSDictionary class]] ? options[@"data"] : nil;
  if (data != nil) {
    content.userInfo = @{@"data" : data, @"id" : @(notificationId)};
  }
  BOOL silent = [options[@"silent"] isKindOfClass:[NSNumber class]] && [options[@"silent"] boolValue];
  if (!silent) {
    content.sound = [UNNotificationSound defaultSound];
  }

  NSString *identifier = [NSString stringWithFormat:@"dsh-%ld", (long)notificationId];
  UNNotificationRequest *request =
      [UNNotificationRequest requestWithIdentifier:identifier content:content trigger:nil];
  [[UNUserNotificationCenter currentNotificationCenter]
      addNotificationRequest:request
           withCompletionHandler:^(NSError *_Nullable error) {
             if (error != nil) {
               reject(@"E_NOTIFICATION", error.localizedDescription ?: @"发送通知失败", error);
             } else {
               resolve(@(notificationId));
             }
           }];
}

RCT_EXPORT_METHOD(cancelNotification
                  : (NSNumber *)notificationId resolve
                  : (RCTPromiseResolveBlock)resolve reject
                  : (RCTPromiseRejectBlock)reject)
{
  NSString *identifier =
      [NSString stringWithFormat:@"dsh-%ld", (long)notificationId.integerValue];
  UNUserNotificationCenter *center = [UNUserNotificationCenter currentNotificationCenter];
  [center removePendingNotificationRequestsWithIdentifiers:@[ identifier ]];
  [center removeDeliveredNotificationsWithIdentifiers:@[ identifier ]];
  resolve(nil);
}

RCT_EXPORT_METHOD(cancelAllNotifications
                  : (RCTPromiseResolveBlock)resolve rejecter
                  : (RCTPromiseRejectBlock)reject)
{
  UNUserNotificationCenter *center = [UNUserNotificationCenter currentNotificationCenter];
  [center removeAllPendingNotificationRequests];
  [center removeAllDeliveredNotifications];
  resolve(nil);
}

RCT_EXPORT_METHOD(getPendingNotificationClick
                  : (RCTPromiseResolveBlock)resolve rejecter
                  : (RCTPromiseRejectBlock)reject)
{
  // iOS 通知点击回调需要 UNUserNotificationCenterDelegate，当前最小实现降级为无待处理点击。
  resolve([NSNull null]);
}

RCT_EXPORT_METHOD(clearPendingNotificationClick
                  : (RCTPromiseResolveBlock)resolve rejecter
                  : (RCTPromiseRejectBlock)reject)
{
  resolve(nil);
}

#pragma mark - 文件分享

- (NSURL *)urlFromShareOptions:(NSDictionary *)options
{
  NSString *path = [options[@"path"] isKindOfClass:[NSString class]] ? options[@"path"] : nil;
  if (path.length > 0) {
    return [NSURL fileURLWithPath:path];
  }
  NSString *uri = [options[@"uri"] isKindOfClass:[NSString class]] ? options[@"uri"] : nil;
  if (uri.length == 0) {
    return nil;
  }
  NSURL *url = [NSURL URLWithString:uri];
  if (url.isFileURL) {
    return url;
  }
  if (url.scheme.length == 0) {
    return [NSURL fileURLWithPath:uri];
  }
  return url;
}

- (void)presentActivityWithItems:(NSArray *)items
                           title:(NSString *)title
                         resolve:(RCTPromiseResolveBlock)resolve
                          reject:(RCTPromiseRejectBlock)reject
{
  if (items.count == 0) {
    reject(@"E_INVALID", @"没有可分享的内容", nil);
    return;
  }
  UIViewController *presenter = RCTPresentedViewController();
  if (presenter == nil) {
    reject(@"E_SHARE", @"当前没有可用的界面来打开分享面板", nil);
    return;
  }
  UIActivityViewController *controller =
      [[UIActivityViewController alloc] initWithActivityItems:items applicationActivities:nil];
  if (title.length > 0) {
    controller.title = title;
  }
  UIPopoverPresentationController *popover = controller.popoverPresentationController;
  if (popover != nil) {
    popover.sourceView = presenter.view;
    popover.sourceRect = CGRectMake(presenter.view.bounds.size.width / 2,
                                    presenter.view.bounds.size.height / 2,
                                    1,
                                    1);
    popover.permittedArrowDirections = 0;
  }
  [presenter presentViewController:controller animated:YES completion:nil];
  resolve(@YES);
}

RCT_EXPORT_METHOD(shareFile
                  : (NSDictionary *)options resolve
                  : (RCTPromiseResolveBlock)resolve reject
                  : (RCTPromiseRejectBlock)reject)
{
  NSURL *url = [self urlFromShareOptions:options];
  if (url == nil) {
    reject(@"E_INVALID", @"缺少文件 uri 或 path", nil);
    return;
  }
  NSString *title = [options[@"title"] isKindOfClass:[NSString class]] ? options[@"title"] : nil;
  [self presentActivityWithItems:@[ url ] title:title resolve:resolve reject:reject];
}

RCT_EXPORT_METHOD(shareFiles
                  : (NSDictionary *)options resolve
                  : (RCTPromiseResolveBlock)resolve reject
                  : (RCTPromiseRejectBlock)reject)
{
  NSArray *rawUris = [options[@"uris"] isKindOfClass:[NSArray class]] ? options[@"uris"] : nil;
  NSMutableArray *items = [NSMutableArray array];
  for (id raw in rawUris) {
    if (![raw isKindOfClass:[NSString class]]) {
      continue;
    }
    NSURL *url = [NSURL URLWithString:raw];
    if (url.isFileURL) {
      [items addObject:url];
    } else if (url.scheme.length == 0) {
      [items addObject:[NSURL fileURLWithPath:raw]];
    } else {
      [items addObject:url];
    }
  }
  NSString *title = [options[@"title"] isKindOfClass:[NSString class]] ? options[@"title"] : nil;
  [self presentActivityWithItems:items title:title resolve:resolve reject:reject];
}

RCT_EXPORT_METHOD(shareText
                  : (NSDictionary *)options resolve
                  : (RCTPromiseResolveBlock)resolve reject
                  : (RCTPromiseRejectBlock)reject)
{
  NSString *text = [options[@"text"] isKindOfClass:[NSString class]] ? options[@"text"] : nil;
  if (text.length == 0) {
    reject(@"E_INVALID", @"分享文本不能为空", nil);
    return;
  }
  NSString *title = [options[@"title"] isKindOfClass:[NSString class]] ? options[@"title"] : nil;
  [self presentActivityWithItems:@[ text ] title:title resolve:resolve reject:reject];
}

RCT_EXPORT_METHOD(getShareableUri
                  : (NSString *)path resolve
                  : (RCTPromiseResolveBlock)resolve reject
                  : (RCTPromiseRejectBlock)reject)
{
  if (path.length == 0) {
    reject(@"E_INVALID", @"缺少文件路径", nil);
    return;
  }
  resolve([[NSURL fileURLWithPath:path] absoluteString]);
}

#pragma mark - 接收分享（用其他应用打开）

- (NSArray *)sharedPayloadsWithClear:(BOOL)clear
{
  NSUserDefaults *defaults = [NSUserDefaults standardUserDefaults];
  NSArray *items = [defaults arrayForKey:kDshPendingSharedFilesKey];
  if (clear) {
    [defaults removeObjectForKey:kDshPendingSharedFilesKey];
  }
  if (![items isKindOfClass:[NSArray class]] || items.count == 0) {
    return @[];
  }
  NSMutableArray *payloads = [NSMutableArray array];
  for (id raw in items) {
    if (![raw isKindOfClass:[NSDictionary class]]) {
      continue;
    }
    NSDictionary *item = (NSDictionary *)raw;
    NSString *path = [item[@"path"] isKindOfClass:[NSString class]] ? item[@"path"] : @"";
    if (path.length == 0) {
      continue;
    }
    NSString *name = [item[@"name"] isKindOfClass:[NSString class]] ? item[@"name"] : path.lastPathComponent;
    NSString *mime =
        [item[@"mimeType"] isKindOfClass:[NSString class]] ? item[@"mimeType"] : @"application/octet-stream";
    NSNumber *size = [item[@"size"] isKindOfClass:[NSNumber class]] ? item[@"size"] : nil;
    NSNumber *receivedAt = [item[@"receivedAt"] isKindOfClass:[NSNumber class]]
        ? item[@"receivedAt"]
        : @((long long)([[NSDate date] timeIntervalSince1970] * 1000));
    NSMutableDictionary *file = [NSMutableDictionary dictionaryWithDictionary:@{
      @"uri" : [[NSURL fileURLWithPath:path] absoluteString],
      @"name" : name,
      @"mimeType" : mime,
      @"localPath" : path,
    }];
    if (size != nil) {
      file[@"size"] = size;
    }
    NSDictionary *payload = @{
      @"id" : [[NSUUID UUID] UUIDString],
      @"kind" : @"file",
      @"files" : @[ file ],
      @"receivedAt" : receivedAt,
      @"source" : @"open-in",
    };
    [payloads addObject:payload];
  }
  return payloads;
}

RCT_EXPORT_METHOD(getSharedContent
                  : (RCTPromiseResolveBlock)resolve rejecter
                  : (RCTPromiseRejectBlock)reject)
{
  resolve([self sharedPayloadsWithClear:YES]);
}

RCT_EXPORT_METHOD(peekSharedContent
                  : (RCTPromiseResolveBlock)resolve rejecter
                  : (RCTPromiseRejectBlock)reject)
{
  resolve([self sharedPayloadsWithClear:NO]);
}

RCT_EXPORT_METHOD(clearSharedContent
                  : (RCTPromiseResolveBlock)resolve rejecter
                  : (RCTPromiseRejectBlock)reject)
{
  [[NSUserDefaults standardUserDefaults] removeObjectForKey:kDshPendingSharedFilesKey];
  resolve(nil);
}

#pragma mark - 下载器

RCT_EXPORT_METHOD(saveUriToDownloads
                  : (NSDictionary *)options resolve
                  : (RCTPromiseResolveBlock)resolve reject
                  : (RCTPromiseRejectBlock)reject)
{
  NSURL *sourceURL = nil;
  NSString *path = [options[@"path"] isKindOfClass:[NSString class]] ? options[@"path"] : nil;
  if (path.length > 0) {
    sourceURL = [NSURL fileURLWithPath:path];
  } else {
    NSString *uri = [options[@"uri"] isKindOfClass:[NSString class]] ? options[@"uri"] : nil;
    if (uri.length > 0) {
      NSURL *url = [NSURL URLWithString:uri];
      if (url.isFileURL) {
        sourceURL = url;
      } else if (url.scheme.length == 0) {
        sourceURL = [NSURL fileURLWithPath:uri];
      }
    }
  }
  if (sourceURL == nil) {
    reject(@"E_INVALID", @"缺少本地文件路径", nil);
    return;
  }
  NSFileManager *fm = [NSFileManager defaultManager];
  NSArray<NSURL *> *docs = [fm URLsForDirectory:NSDocumentDirectory inDomains:NSUserDomainMask];
  if (docs.count == 0) {
    reject(@"E_STORAGE", @"无法访问文档目录", nil);
    return;
  }
  NSURL *downloadsDir = [docs.firstObject URLByAppendingPathComponent:@"Downloads" isDirectory:YES];
  NSError *error = nil;
  if (![fm createDirectoryAtURL:downloadsDir
      withIntermediateDirectories:YES
                       attributes:nil
                            error:&error]) {
    reject(@"E_STORAGE", error.localizedDescription ?: @"无法创建下载目录", error);
    return;
  }
  NSString *desiredName =
      [options[@"fileName"] isKindOfClass:[NSString class]] ? options[@"fileName"] : nil;
  if (desiredName.length == 0) {
    desiredName = sourceURL.lastPathComponent;
  }
  if (desiredName.length == 0) {
    desiredName = @"download.bin";
  }
  NSURL *targetURL = [downloadsDir URLByAppendingPathComponent:desiredName];
  NSInteger suffix = 1;
  while ([fm fileExistsAtPath:targetURL.path] && suffix < 1000) {
    NSString *base = desiredName.stringByDeletingPathExtension;
    NSString *ext = desiredName.pathExtension;
    NSString *candidate =
        ext.length > 0 ? [NSString stringWithFormat:@"%@ (%ld).%@", base, (long)suffix, ext]
                       : [NSString stringWithFormat:@"%@ (%ld)", base, (long)suffix];
    targetURL = [downloadsDir URLByAppendingPathComponent:candidate];
    suffix += 1;
  }
  if (![fm copyItemAtURL:sourceURL toURL:targetURL error:&error]) {
    reject(@"E_SAVE", error.localizedDescription ?: @"保存文件失败", error);
    return;
  }
  NSDictionary *attributes = [fm attributesOfItemAtPath:targetURL.path error:nil];
  NSNumber *size = [attributes[NSFileSize] isKindOfClass:[NSNumber class]] ? attributes[NSFileSize] : @0;
  NSString *mime =
      [options[@"mimeType"] isKindOfClass:[NSString class]] ? options[@"mimeType"] : @"application/octet-stream";
  resolve(@{
    @"id" : [[NSUUID UUID] UUIDString],
    @"uri" : targetURL.absoluteString,
    @"path" : targetURL.path,
    @"fileName" : targetURL.lastPathComponent,
    @"mimeType" : mime,
    @"bytes" : size,
  });
}

RCT_EXPORT_METHOD(downloadUrl
                  : (NSDictionary *)options resolve
                  : (RCTPromiseResolveBlock)resolve reject
                  : (RCTPromiseRejectBlock)reject)
{
  reject(@"E_UNSUPPORTED", @"iOS 请由 JS 流式下载后调用 saveUriToDownloads 保存到文档目录", nil);
}

RCT_EXPORT_METHOD(cancelDownload
                  : (NSString *)taskId resolve
                  : (RCTPromiseResolveBlock)resolve reject
                  : (RCTPromiseRejectBlock)reject)
{
  resolve(@NO);
}

#pragma mark - 保活（iOS 降级）

RCT_EXPORT_METHOD(startKeepAlive
                  : (NSDictionary *)options resolve
                  : (RCTPromiseResolveBlock)resolve reject
                  : (RCTPromiseRejectBlock)reject)
{
  // iOS 不允许常驻前台服务；由 JS 侧提示用户保持前台。
  resolve(@NO);
}

RCT_EXPORT_METHOD(stopKeepAlive
                  : (RCTPromiseResolveBlock)resolve rejecter
                  : (RCTPromiseRejectBlock)reject)
{
  resolve(@YES);
}

RCT_EXPORT_METHOD(isKeepAliveRunning
                  : (RCTPromiseResolveBlock)resolve rejecter
                  : (RCTPromiseRejectBlock)reject)
{
  resolve(@NO);
}

#pragma mark - 桌面小组件（iOS 降级，无 WidgetKit 扩展）

RCT_EXPORT_METHOD(updateWidget
                  : (NSDictionary *)data resolve
                  : (RCTPromiseResolveBlock)resolve reject
                  : (RCTPromiseRejectBlock)reject)
{
  resolve(@NO);
}

RCT_EXPORT_METHOD(getWidgetData
                  : (RCTPromiseResolveBlock)resolve rejecter
                  : (RCTPromiseRejectBlock)reject)
{
  resolve([NSNull null]);
}

RCT_EXPORT_METHOD(refreshWidget
                  : (RCTPromiseResolveBlock)resolve rejecter
                  : (RCTPromiseRejectBlock)reject)
{
  resolve(nil);
}

#pragma mark - OTA（iOS 不支持 APK）

RCT_EXPORT_METHOD(getInstallerStatus
                  : (RCTPromiseResolveBlock)resolve rejecter
                  : (RCTPromiseRejectBlock)reject)
{
  NSDictionary *info = [[NSBundle mainBundle] infoDictionary];
  NSString *versionName = [info[@"CFBundleShortVersionString"] isKindOfClass:[NSString class]]
      ? info[@"CFBundleShortVersionString"]
      : @"";
  NSNumber *versionCode = @([info[@"CFBundleVersion"] integerValue]);
  resolve(@{
    @"canInstall" : @NO,
    @"unknownSourcesAllowed" : @NO,
    @"packageName" : [[NSBundle mainBundle] bundleIdentifier] ?: @"",
    @"versionCode" : versionCode,
    @"versionName" : versionName,
  });
}

RCT_EXPORT_METHOD(openUnknownSourcesSettings
                  : (RCTPromiseResolveBlock)resolve rejecter
                  : (RCTPromiseRejectBlock)reject)
{
  resolve(nil);
}

RCT_EXPORT_METHOD(downloadApk
                  : (NSDictionary *)options resolve
                  : (RCTPromiseResolveBlock)resolve reject
                  : (RCTPromiseRejectBlock)reject)
{
  reject(@"E_UNSUPPORTED", @"iOS 不支持 APK 下载与安装", nil);
}

RCT_EXPORT_METHOD(cancelApkDownload
                  : (NSString *)taskId resolve
                  : (RCTPromiseResolveBlock)resolve reject
                  : (RCTPromiseRejectBlock)reject)
{
  resolve(@NO);
}

RCT_EXPORT_METHOD(verifyApk
                  : (NSDictionary *)options resolve
                  : (RCTPromiseResolveBlock)resolve reject
                  : (RCTPromiseRejectBlock)reject)
{
  reject(@"E_UNSUPPORTED", @"iOS 不支持 APK 校验", nil);
}

RCT_EXPORT_METHOD(installApk
                  : (NSDictionary *)options resolve
                  : (RCTPromiseResolveBlock)resolve reject
                  : (RCTPromiseRejectBlock)reject)
{
  reject(@"E_UNSUPPORTED", @"iOS 不支持 APK 安装", nil);
}

#pragma mark - 权限

RCT_EXPORT_METHOD(getPermissionState
                  : (NSString *)type resolve
                  : (RCTPromiseResolveBlock)resolve reject
                  : (RCTPromiseRejectBlock)reject)
{
  NSString *normalized = type.lowercaseString;
  if ([normalized isEqualToString:@"notifications"] || [normalized isEqualToString:@"notification"]) {
    [[UNUserNotificationCenter currentNotificationCenter]
        getNotificationSettingsWithCompletionHandler:^(UNNotificationSettings *_Nonnull settings) {
          resolve([self notificationStateFromSettings:settings]);
        }];
  } else if ([normalized isEqualToString:@"storage"]) {
    resolve(@"granted");
  } else {
    resolve(@"unavailable");
  }
}

RCT_EXPORT_METHOD(requestPermission
                  : (NSString *)type resolve
                  : (RCTPromiseResolveBlock)resolve reject
                  : (RCTPromiseRejectBlock)reject)
{
  NSString *normalized = type.lowercaseString;
  if ([normalized isEqualToString:@"notifications"] || [normalized isEqualToString:@"notification"]) {
    UNAuthorizationOptions options =
        UNAuthorizationOptionAlert | UNAuthorizationOptionSound | UNAuthorizationOptionBadge;
    [[UNUserNotificationCenter currentNotificationCenter]
        requestAuthorizationWithOptions:options
                      completionHandler:^(BOOL granted, NSError *_Nullable error) {
                        resolve(granted ? @"granted" : @"denied");
                      }];
  } else if ([normalized isEqualToString:@"storage"]) {
    resolve(@"granted");
  } else {
    resolve(@"unavailable");
  }
}

@end
