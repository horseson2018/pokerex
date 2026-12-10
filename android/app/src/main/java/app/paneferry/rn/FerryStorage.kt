package app.paneferry.rn

import android.content.Context
import org.json.JSONObject

/** Small JSON records, one SharedPreferences entry per key, matching the iOS record directory. */
class FerryStorage(context: Context) {
  private val prefs = context.getSharedPreferences("PaneFerryRN", Context.MODE_PRIVATE)

  @Synchronized fun load(): String {
    val records = JSONObject()
    for ((key, value) in prefs.all) {
      if (value is String) records.put(key, value)
    }
    return records.toString()
  }

  @Synchronized fun store(key: String, value: String?, durable: Boolean) {
    val editor = prefs.edit()
    if (value == null) editor.remove(key) else editor.putString(key, value)
    if (durable) editor.commit() else editor.apply()
  }

  @Synchronized fun flush() {
    prefs.edit().commit()
  }
}
