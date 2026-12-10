package app.paneferry.rn

import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class FerryMarkdownTest {
  @Test
  fun parsesHeadingAndInlineStyles() {
    val blocks = JSONArray(
      FerryMarkdown.parse(
        """
        # Title

        **bold** and `code`
        """.trimIndent(),
      ),
    )
    assertEquals(2, blocks.length())
    val heading = blocks.getJSONObject(0)
    assertEquals("h", heading.getString("kind"))
    assertEquals(1, heading.getInt("level"))
    val paragraph = blocks.getJSONObject(1)
    val runs = paragraph.getJSONArray("runs")
    assertEquals("bold", runs.getJSONObject(0).getString("text"))
    assertTrue(runs.getJSONObject(0).getBoolean("bold"))
    assertEquals("code", runs.getJSONObject(2).getString("text"))
    assertTrue(runs.getJSONObject(2).getBoolean("code"))
  }

  @Test
  fun parsesFencedCodeListsAndQuotes() {
    val blocks = JSONArray(
      FerryMarkdown.parse(
        """
        > quoted

        - first
        - second

        ```kotlin
        val x = 1
        ```

        ---
        """.trimIndent(),
      ),
    )
    assertEquals("p", blocks.getJSONObject(0).getString("kind"))
    assertEquals(1, blocks.getJSONObject(0).getInt("quote"))
    assertEquals(1, blocks.getJSONObject(1).getJSONArray("runs").length())
    assertEquals("•", blocks.getJSONObject(1).getString("marker"))
    assertEquals("•", blocks.getJSONObject(2).getString("marker"))
    assertEquals("kotlin", blocks.getJSONObject(3).getString("language"))
    assertEquals("val x = 1", blocks.getJSONObject(3).getString("body"))
    assertEquals("hr", blocks.getJSONObject(4).getString("kind"))
  }

  @Test
  fun plainTextStaysOneParagraph() {
    val blocks = JSONArray(FerryMarkdown.parse("hello world"))
    assertEquals(1, blocks.length())
    assertEquals(
      "hello world",
      blocks.getJSONObject(0).getJSONArray("runs").getJSONObject(0).getString("text"),
    )
  }
}
