package app.paneferry.rn

import com.facebook.react.module.annotations.ReactModule
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.ViewManagerDelegate
import com.facebook.react.viewmanagers.FerryGridManagerDelegate
import com.facebook.react.viewmanagers.FerryGridManagerInterface

@ReactModule(name = FerryGridManager.REACT_CLASS)
class FerryGridManager :
  SimpleViewManager<FerryGridView>(), FerryGridManagerInterface<FerryGridView> {
  private val delegate = FerryGridManagerDelegate(this)

  override fun getName(): String = REACT_CLASS

  override fun createViewInstance(context: ThemedReactContext): FerryGridView = FerryGridView(context)

  override fun getDelegate(): ViewManagerDelegate<FerryGridView> = delegate

  override fun setSnapshot(view: FerryGridView, value: String?) = view.setSnapshot(value)

  override fun setTarget(view: FerryGridView, value: String?) = view.setOwner(value)

  override fun setKeyboardActive(view: FerryGridView, value: Boolean) = view.setKeyboardActive(value)

  override fun setInputLabel(view: FerryGridView, value: String?) = view.setInputLabel(value)

  override fun setScreenLabel(view: FerryGridView, value: String?) = view.setScreenLabel(value)

  override fun setWidthMode(view: FerryGridView, value: String?) = view.setWidthMode(value)

  override fun setFontScale(view: FerryGridView, value: Double) = view.setFontScale(value)

  override fun setInitialX(view: FerryGridView, value: Double) = view.setInitialX(value)

  override fun setInitialY(view: FerryGridView, value: Double) = view.setInitialY(value)

  companion object {
    const val REACT_CLASS = "FerryGrid"
  }
}
