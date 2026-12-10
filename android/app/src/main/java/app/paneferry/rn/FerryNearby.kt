package app.paneferry.rn

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.net.wifi.WifiManager
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap

/** Bonjour discovery of the Mac companion, matching the iOS Nearby browser. */
class FerryNearby(context: Context) {
  private val nsd = context.getSystemService(Context.NSD_SERVICE) as NsdManager
  private val wifi = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
  private val hosts = ConcurrentHashMap<String, String>()
  private val routes = ConcurrentHashMap<String, String>()
  private val ids = ConcurrentHashMap<String, String>()
  private var discovery: NsdManager.DiscoveryListener? = null
  private var multicast: WifiManager.MulticastLock? = null
  @Volatile var error = ""

  fun start() {
    if (discovery != null) return
    error = ""
    multicast = wifi?.createMulticastLock("pokerex-nsd")?.apply {
      setReferenceCounted(false)
      try {
        acquire()
      } catch (_: Exception) {
      }
    }
    val listener =
      object : NsdManager.DiscoveryListener {
        override fun onDiscoveryStarted(serviceType: String) {}

        override fun onServiceFound(service: NsdServiceInfo) {
          if (service.serviceType != SERVICE) return
          try {
            nsd.resolveService(
              service,
              object : NsdManager.ResolveListener {
                override fun onResolveFailed(info: NsdServiceInfo, code: Int) {}

                override fun onServiceResolved(info: NsdServiceInfo) {
                  val host = info.host?.hostAddress?.trimEnd('.') ?: return
                  if (host.isEmpty()) return
                  val address = if (host.contains(':')) "https://[" + host + "]:" + info.port else "https://" + host + ":" + info.port
                  hosts[info.serviceName] = address
                  val id = info.attributes?.get("id")?.toString(Charsets.UTF_8)
                  if (!id.isNullOrEmpty()) {
                    ids[info.serviceName] = id
                    routes[id] = address
                  }
                }
              },
            )
          } catch (_: Exception) {
          }
        }

        override fun onServiceLost(service: NsdServiceInfo) {
          hosts.remove(service.serviceName)
          ids.remove(service.serviceName)?.let { routes.remove(it) }
        }

        override fun onDiscoveryStopped(serviceType: String) {}

        override fun onStartDiscoveryFailed(serviceType: String, code: Int) {
          error = "无法发现附近设备，请检查本地网络权限。"
        }

        override fun onStopDiscoveryFailed(serviceType: String, code: Int) {}
      }
    discovery = listener
    try {
      nsd.discoverServices(SERVICE, NsdManager.PROTOCOL_DNS_SD, listener)
    } catch (e: Exception) {
      discovery = null
      error = "无法发现附近设备，请检查本地网络权限。"
    }
  }

  fun stop() {
    try {
      discovery?.let { nsd.stopServiceDiscovery(it) }
    } catch (_: Exception) {
    }
    discovery = null
    multicast?.let {
      try {
        if (it.isHeld) it.release()
      } catch (_: Exception) {
      }
    }
    multicast = null
    hosts.clear()
    routes.clear()
    ids.clear()
  }

  fun json(): String =
    JSONObject()
      .put("hosts", JSONObject(hosts.toMap()))
      .put("routes", JSONObject(routes.toMap()))
      .put("error", error)
      .toString()

  companion object {
    private const val SERVICE = "_paneferry._tcp."
  }
}
