package app.paneferry.rn

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class FerryProtocolTest {
  @Test
  fun proofMatchesKnownVector() {
    assertEquals(
      "4B6 E2F D83",
      FerryProtocol.proof("handle", "challenge", "secret", "serverPin", "phonePin"),
    )
  }

  @Test
  fun secretIs32BytesOfHex() {
    val secret = FerryProtocol.randomSecret()
    assertEquals(64, secret.length)
    assertTrue(secret.all { it in '0'..'9' || it in 'a'..'f' })
  }
}
