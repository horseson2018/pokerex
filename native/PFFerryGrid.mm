#import <React/RCTViewComponentView.h>
#import <react/renderer/components/FerrySpec/ComponentDescriptors.h>
#import <react/renderer/components/FerrySpec/Props.h>
#import <react/renderer/components/FerrySpec/EventEmitters.h>
#import <AVFoundation/AVFoundation.h>
#import <UserNotifications/UserNotifications.h>
#import <React-RCTAppDelegate/RCTDefaultReactNativeFactoryDelegate.h>
#import "PaneFerryRN-Swift.h"
#include <algorithm>
#include <charconv>
#include <cmath>
using namespace facebook::react;

@interface PFFerryGrid : RCTViewComponentView
@end

@implementation PFFerryGrid {
  PFGridScroll *_grid;
  BOOL _needsGridProps;
}
+ (ComponentDescriptorProvider)componentDescriptorProvider {
  return concreteComponentDescriptorProvider<FerryGridComponentDescriptor>();
}
- (instancetype)initWithFrame:(CGRect)frame {
  if ((self = [super initWithFrame:frame])) {
    _props = std::make_shared<const FerryGridProps>();
    _grid = [[PFGridScroll alloc] initWithFrame:self.bounds];
    self.contentView = _grid;
    __weak PFFerryGrid *weakSelf = self;
    _grid.inputTapped = ^(NSString *owner) {
      PFFerryGrid *view = weakSelf;
      if (!view || !view->_eventEmitter) return;
      std::static_pointer_cast<const FerryGridEventEmitter>(view->_eventEmitter)->onInputTap({std::string(owner.UTF8String)});
    };
    _grid.inputBlurred = ^(NSString *owner) {
      PFFerryGrid *view = weakSelf;
      if (!view || !view->_eventEmitter) return;
      std::static_pointer_cast<const FerryGridEventEmitter>(view->_eventEmitter)->onInputBlur({std::string(owner.UTF8String)});
    };
    _grid.positionChanged = ^(NSString *owner, CGPoint point) {
      PFFerryGrid *view = weakSelf;
      if (!view || !view->_eventEmitter) return;
      auto emitter = std::static_pointer_cast<const FerryGridEventEmitter>(view->_eventEmitter);
      emitter->onPosition({std::string(owner.UTF8String), point.x, point.y});
    };
    _grid.viewportChanged = ^(NSString *owner, NSInteger columns, NSInteger rows) {
      PFFerryGrid *view = weakSelf;
      if (!view || !view->_eventEmitter) return;
      std::static_pointer_cast<const FerryGridEventEmitter>(view->_eventEmitter)->onViewport({
        std::string(owner.UTF8String), static_cast<int>(columns), static_cast<int>(rows)});
    };
    _grid.committed = ^(NSString *text) {
      PFFerryGrid *view = weakSelf;
      if (!view || !view->_eventEmitter) return;
      auto emitter = std::static_pointer_cast<const FerryGridEventEmitter>(view->_eventEmitter);
      emitter->onCommit({std::string(text.UTF8String ?: "")});
    };
    _grid.imageTapped = ^(NSString *owner, NSString *mediaId) {
      PFFerryGrid *view = weakSelf;
      if (!view || !view->_eventEmitter) return;
      auto emitter = std::static_pointer_cast<const FerryGridEventEmitter>(view->_eventEmitter);
      emitter->onImageTap({std::string(owner.UTF8String ?: ""), std::string(mediaId.UTF8String ?: "")});
    };
  }
  return self;
}
- (void)updateProps:(Props::Shared const &)props oldProps:(Props::Shared const &)oldProps {
  const auto &next = *std::static_pointer_cast<const FerryGridProps>(props);
  const auto &previous = *std::static_pointer_cast<const FerryGridProps>(_props);
  if (_needsGridProps || next.widthMode != previous.widthMode || next.fontScale != previous.fontScale) {
    [_grid applyLayoutMode:[NSString stringWithUTF8String:next.widthMode.c_str()]
                 fontScale:next.fontScale];
  }
  if (_needsGridProps || next.snapshot != previous.snapshot || next.target != previous.target) {
    [_grid applyFrame:[NSString stringWithUTF8String:next.snapshot.c_str()]
                owner:[NSString stringWithUTF8String:next.target.c_str()]
               offset:CGPointMake(next.initialX, next.initialY)];
  }
  if (_needsGridProps || next.inputLabel != previous.inputLabel || next.screenLabel != previous.screenLabel) {
    [_grid applyInputLabel:[NSString stringWithUTF8String:next.inputLabel.c_str()]
               screenLabel:[NSString stringWithUTF8String:next.screenLabel.c_str()]];
  }
  if (_needsGridProps || next.keyboardActive != previous.keyboardActive) [_grid keyboard:next.keyboardActive];
  _needsGridProps = NO;
  [super updateProps:props oldProps:oldProps];
}
- (void)prepareForRecycle {
  [super prepareForRecycle];
  [_grid keyboard:NO];
  [_grid applyLayoutMode:@"auto" fontScale:1.0];
  [_grid applyFrame:@"" owner:@"" offset:CGPointZero];
  _needsGridProps = YES;
}
@end

static UIImageSymbolWeight symbolWeight(const std::string &weight) {
  if (weight == "regular") return UIImageSymbolWeightRegular;
  if (weight == "semibold") return UIImageSymbolWeightSemibold;
  if (weight == "bold") return UIImageSymbolWeightBold;
  return UIImageSymbolWeightMedium;
}

static UIColor *symbolTint(const std::string &tint) {
  if ((tint.size() != 4 && tint.size() != 7 && tint.size() != 9) || tint.front() != '#') {
    return UIColor.labelColor;
  }
  // Expand short RGB and supply opaque alpha so all forms decode as RRGGBBAA.
  std::string hex = tint.substr(1);
  if (hex.size() == 3) hex = {hex[0], hex[0], hex[1], hex[1], hex[2], hex[2]};
  if (hex.size() == 6) hex += "FF";
  uint32_t rgba = 0;
  const char *end = hex.data() + hex.size();
  const auto result = std::from_chars(hex.data(), end, rgba, 16);
  if (result.ec != std::errc{} || result.ptr != end) return UIColor.labelColor;
  return [UIColor colorWithRed:((rgba >> 24) & 0xff) / 255.0
                         green:((rgba >> 16) & 0xff) / 255.0
                          blue:((rgba >> 8) & 0xff) / 255.0
                         alpha:(rgba & 0xff) / 255.0];
}

@interface PFFerrySymbol : RCTViewComponentView
@end

@implementation PFFerrySymbol {
  UIImageView *_imageView;
  BOOL _needsSymbolProps;
}
+ (ComponentDescriptorProvider)componentDescriptorProvider {
  return concreteComponentDescriptorProvider<FerrySymbolComponentDescriptor>();
}
- (instancetype)initWithFrame:(CGRect)frame {
  if ((self = [super initWithFrame:frame])) {
    _props = std::make_shared<const FerrySymbolProps>();
    _needsSymbolProps = YES;
    _imageView = [[UIImageView alloc] initWithFrame:self.bounds];
    _imageView.contentMode = UIViewContentModeScaleAspectFit;
    _imageView.userInteractionEnabled = NO;
    self.contentView = _imageView;
  }
  return self;
}
- (void)updateProps:(Props::Shared const &)props oldProps:(Props::Shared const &)oldProps {
  const auto &next = static_cast<const FerrySymbolProps &>(*props);
  const auto &previous = static_cast<const FerrySymbolProps &>(*_props);
  if (_needsSymbolProps || next.name != previous.name || next.size != previous.size ||
      next.weight != previous.weight) {
    UIImage *image = nil;
    if (!next.name.empty()) {
      NSString *name = [[NSString alloc] initWithBytes:next.name.data()
                                                length:next.name.size()
                                              encoding:NSUTF8StringEncoding];
      CGFloat size = std::isnan(next.size) ? 18 : std::clamp(next.size, 8.0, 64.0);
      UIImageSymbolConfiguration *config =
          [UIImageSymbolConfiguration configurationWithPointSize:size weight:symbolWeight(next.weight)];
      image = [UIImage systemImageNamed:name withConfiguration:config];
    }
    _imageView.image = [image imageWithRenderingMode:UIImageRenderingModeAlwaysTemplate];
  }
  if (_needsSymbolProps || next.tint != previous.tint) {
    _imageView.tintColor = symbolTint(next.tint);
  }
  _needsSymbolProps = NO;
  [super updateProps:props oldProps:oldProps];
}
- (void)prepareForRecycle {
  [super prepareForRecycle];
  _needsSymbolProps = YES;
  _imageView.image = nil;
}
@end
