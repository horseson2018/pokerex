package app.paneferry.rn

import android.content.Intent
import org.json.JSONObject

/** Deep links and push payloads handed from MainActivity to the JS inbox poller. */
object FerryInbox {
  @Volatile private var link: String? = null
  @Volatile private var event: String? = null

  fun consume(intent: Intent?) {
    val data = intent?.data ?: return
    if (data.scheme != "paneferryrn") return
    link = data.toString()
    event = data.getQueryParameter("event")
  }

  @Synchronized fun take(): JSONObject {
    val result =
      JSONObject()
        .put("url", link ?: "")
        .put("event", event ?: "")
        .put("token", "")
        .put("push", false)
    link = null
    event = null
    return result
  }
}
