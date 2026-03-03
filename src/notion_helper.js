function parseTextToNotionBlocks(text) {
  return text
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => {
      let content = line.trim();
      if (content.startsWith("- ") || content.startsWith("* ")) {
        return {
          object: "block",
          type: "bulleted_list_item",
          bulleted_list_item: {
            rich_text: parseRichText(content.substring(2)),
          },
        };
      }
      if (content.startsWith("### ")) {
        return {
          object: "block",
          type: "heading_3",
          heading_3: { rich_text: parseRichText(content.substring(4)) },
        };
      }
      return {
        object: "block",
        type: "paragraph",
        paragraph: { rich_text: parseRichText(content) },
      };
    });
}

function parseRichText(text) {
  const parts = text.split(/(\*\*.*?\*\*)/g);
  return parts.map((part) => {
    if (part.startsWith("**") && part.endsWith("**")) {
      return {
        type: "text",
        text: { content: part.replace(/\*\*/g, "") },
        annotations: { bold: true },
      };
    }
    return { type: "text", text: { content: part } };
  });
}

module.exports = { parseTextToNotionBlocks, parseRichText };
