package app.paneferry.rn

import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.model.ReactModuleInfo
import com.facebook.react.module.model.ReactModuleInfoProvider
import com.facebook.react.uimanager.ViewManager
import com.facebook.fbreact.specs.NativeFerrySpec

class FerryPackage : BaseReactPackage() {
  override fun getModule(name: String, reactContext: ReactApplicationContext): NativeModule? =
    if (name == NativeFerrySpec.NAME) FerryModule(reactContext) else null

  override fun getReactModuleInfoProvider(): ReactModuleInfoProvider {
    val info =
      ReactModuleInfo(
        NativeFerrySpec.NAME,
        FerryModule::class.java.name,
        false,
        false,
        false,
        BuildConfig.IS_NEW_ARCHITECTURE_ENABLED,
      )
    return ReactModuleInfoProvider { mapOf(NativeFerrySpec.NAME to info) }
  }

  override fun createViewManagers(
    reactContext: ReactApplicationContext
  ): List<ViewManager<*, *>> = listOf(FerryGridManager())
}
