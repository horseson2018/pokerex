#import <FerrySpec/FerrySpec.h>
#import <AVFoundation/AVFoundation.h>
#import <UserNotifications/UserNotifications.h>
#import <React-RCTAppDelegate/RCTDefaultReactNativeFactoryDelegate.h>
#import "PaneFerryRN-Swift.h"

@interface RCTNativeFerry : NSObject <NativeFerrySpec>
@end

@implementation RCTNativeFerry {
  PFCore *_core;
}
RCT_EXPORT_MODULE(NativeFerry)
+ (BOOL)requiresMainQueueSetup { return YES; }
- (instancetype)init {
  if ((self = [super init])) { _core = [PFCore new]; }
  return self;
}
static void (^completion(RCTPromiseResolveBlock resolve, RCTPromiseRejectBlock reject, BOOL flag))(NSString *,NSString *) {
  return ^(NSString *value, NSString *error) {
    if (error) { reject(@"paneferry",error,nil); }
    else { resolve(flag ? @YES : value); }
  };
}
- (void)open:(NSString *)address pin:(NSString *)pin slot:(NSString *)slot resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject {
  [_core open:address pin:pin slot:slot reply:completion(resolve,reject,NO)];
}
- (void)close:(NSString *)handle { [_core close:handle]; }
- (void)pair:(NSString *)handle token:(NSString *)token resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject {
  [_core pair:handle token:token reply:completion(resolve,reject,NO)];
}
- (void)pairStatus:(NSString *)handle transaction:(NSString *)transaction resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject {
  [_core status:handle transaction:transaction reply:completion(resolve,reject,NO)];
}
- (void)rpc:(NSString *)handle request:(NSString *)request resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject {
  [_core rpc:handle request:request reply:completion(resolve,reject,NO)];
}
- (void)removeIdentity:(NSString *)slot { [_core removeIdentity:slot]; }
- (void)nearby:(BOOL)enabled resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject {
  [_core nearby:enabled reply:completion(resolve,reject,NO)];
}
- (void)scan:(NSString *)cancelTitle resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject {
  [_core scan:cancelTitle reply:completion(resolve,reject,NO)];
}
- (void)pickImages:(double)maxCount resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject {
  dispatch_async(dispatch_get_main_queue(), ^{
    [self->_core pickImages:(NSInteger)maxCount reply:completion(resolve,reject,NO)];
  });
}
- (void)pickFiles:(double)maxCount resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject {
  [_core pickFiles:(NSInteger)maxCount reply:completion(resolve,reject,NO)];
}
- (void)systemState:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject {
  [_core systemState:completion(resolve,reject,NO)];
}
- (void)enablePush:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject {
  [_core enablePush:completion(resolve,reject,YES)];
}
- (void)dismissLaunchCover { [_core dismissLaunchCover]; }
- (void)transition:(NSString *)ticket phase:(NSString *)phase reduced:(BOOL)reduced {
  [_core transition:ticket phase:phase reduced:reduced];
}
- (void)haptic:(NSString *)style { [_core haptic:style]; }
- (void)load:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject {
  [_core storage:@"read" key:@"" value:nil durable:NO reply:completion(resolve,reject,NO)];
}
- (void)store:(NSString *)key value:(NSString *)value durable:(BOOL)durable resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject {
  [_core storage:@"write" key:key value:value durable:durable reply:completion(resolve,reject,YES)];
}
- (void)flush:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject {
  [_core storage:@"flush" key:@"" value:nil durable:YES reply:completion(resolve,reject,YES)];
}
- (void)markdown:(NSString *)text resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject {
  [_core markdown:text reply:completion(resolve,reject,NO)];
}
- (void)cacheMedia:(NSString *)mediaId mime:(NSString *)mime base64:(NSString *)base64 resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject {
  [_core cacheMedia:mediaId mime:mime base64:base64 reply:completion(resolve,reject,NO)];
}
- (void)shareMedia:(NSString *)filePath resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject {
  dispatch_async(dispatch_get_main_queue(), ^{
    [self->_core shareMedia:filePath reply:completion(resolve,reject,YES)];
  });
}
- (void)saveToPhotos:(NSString *)filePath resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject {
  [_core saveToPhotos:filePath reply:completion(resolve,reject,YES)];
}
- (void)copy:(NSString *)text { [_core copyText:text]; }
- (void)biometry:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject {
  [_core biometry:completion(resolve,reject,NO)];
}
- (void)authenticate:(NSString *)reason resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject {
  [_core authenticate:reason reply:completion(resolve,reject,NO)];
}
- (NSString *)uuid { return [NSUUID UUID].UUIDString; }
- (std::shared_ptr<facebook::react::TurboModule>)getTurboModule:(const facebook::react::ObjCTurboModule::InitParams &)params {
  return std::make_shared<facebook::react::NativeFerrySpecJSI>(params);
}
@end
