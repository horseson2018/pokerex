package app.paneferry.rn

import org.commonmark.node.BlockQuote
import org.commonmark.node.BulletList
import org.commonmark.node.Code
import org.commonmark.node.Emphasis
import org.commonmark.node.FencedCodeBlock
import org.commonmark.node.HardLineBreak
import org.commonmark.node.Heading
import org.commonmark.node.IndentedCodeBlock
import org.commonmark.node.Link
import org.commonmark.node.ListItem
import org.commonmark.node.Node
import org.commonmark.node.OrderedList
import org.commonmark.node.Paragraph
import org.commonmark.node.SoftLineBreak
import org.commonmark.node.StrongEmphasis
import org.commonmark.node.Text
import org.commonmark.node.ThematicBreak
import org.commonmark.parser.Parser
import org.json.JSONArray
import org.json.JSONObject

/** Markdown to the block/run JSON contract used by the chat timeline. */
object FerryMarkdown {
  private val parser = Parser.builder().build()

  fun parse(source: String): String {
    if (source.isEmpty()) return "[]"
    val walker = Walker()
    walker.walk(parser.parse(source), 0, 0, "")
    return walker.output.toString()
  }

  private class Walker {
    val output = JSONArray()
    private var sequence = 0

    private fun emit(block: JSONObject) {
      block.put("id", sequence++)
      output.put(block)
    }

    fun walk(node: Node, quote: Int, depth: Int, marker: String) {
      var child = node.firstChild
      while (child != null) {
        when (child) {
          is Heading ->
            emit(
              container("h", quote, depth, "")
                .put("level", child.level)
                .put("runs", runs(child))
            )
          is Paragraph -> emit(container("p", quote, depth, marker).put("runs", runs(child)))
          is FencedCodeBlock ->
            emit(
              container("code", quote, depth, "")
                .put("language", (child.info ?: "").trim().split(Regex("\\s+")).firstOrNull() ?: "")
                .put("body", child.literal.orEmpty().removeSuffix("\n"))
            )
          is IndentedCodeBlock ->
            emit(
              container("code", quote, depth, "")
                .put("language", "")
                .put("body", child.literal.orEmpty().removeSuffix("\n"))
            )
          is ThematicBreak -> emit(container("hr", quote, depth, ""))
          is BlockQuote -> walk(child, quote + 1, depth, "")
          is BulletList -> listItems(child, quote, depth, false, 1)
          is OrderedList -> listItems(child, quote, depth, true, child.startNumber)
          else -> walk(child, quote, depth, "")
        }
        child = child.next
      }
    }

    private fun listItems(list: Node, quote: Int, depth: Int, ordered: Boolean, start: Int) {
      var index = start
      var item = list.firstChild
      while (item != null) {
        if (item is ListItem) {
          var first = true
          var part = item.firstChild
          while (part != null) {
            val label = if (first && part is Paragraph) (if (ordered) "" + index + "." else "•") else ""
            if (part is Paragraph) {
              emit(container("p", quote, depth + 1, label).put("runs", runs(part)))
            } else {
              walk(part, quote, depth + 1, "")
            }
            first = false
            part = part.next
          }
        }
        index++
        item = item.next
      }
    }

    private fun container(kind: String, quote: Int, depth: Int, marker: String): JSONObject =
      JSONObject()
        .put("kind", kind)
        .put("quote", quote)
        .put("depth", depth)
        .put("marker", marker)

    private fun runs(root: Node): JSONArray {
      val list = ArrayList<JSONObject>()
      fun add(text: String, bold: Boolean, italic: Boolean, code: Boolean, link: String) {
        if (text.isEmpty()) return
        val last = list.lastOrNull()
        if (last != null &&
          last.optBoolean("bold") == bold &&
          last.optBoolean("italic") == italic &&
          last.optBoolean("code") == code &&
          last.optString("link") == link
        ) {
          last.put("text", last.optString("text") + text)
          return
        }
        list.add(
          JSONObject()
            .put("text", text)
            .put("bold", bold)
            .put("italic", italic)
            .put("code", code)
            .put("link", link)
        )
      }
      fun walk(node: Node, bold: Boolean, italic: Boolean, code: Boolean, link: String) {
        var child = node.firstChild
        while (child != null) {
          when (child) {
            is Text -> add(child.literal.orEmpty(), bold, italic, code, link)
            is Code -> add(child.literal.orEmpty(), bold, italic, true, link)
            is StrongEmphasis -> walk(child, true, italic, code, link)
            is Emphasis -> walk(child, bold, true, code, link)
            is Link -> walk(child, bold, italic, code, child.destination)
            is SoftLineBreak, is HardLineBreak -> add("\n", bold, italic, code, link)
            else -> walk(child, bold, italic, code, link)
          }
          child = child.next
        }
      }
      walk(root, false, false, false, "")
      return JSONArray(list)
    }
  }
}
