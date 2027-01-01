import { memo } from "react";
import Markdown from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import remarkBreaks from "remark-breaks";
export default memo(function RichText({ text }: { text: string }) {
  return (
    <div className="chat-text">
      <Markdown
        skipHtml
        disallowedElements={["img"]}
        remarkPlugins={[remarkBreaks]}
        rehypePlugins={[rehypeHighlight]}
        components={{
          h1: ({ children }) => <h3>{children}</h3>,
          a: ({ href, children }) => (
            <a target="_blank" rel="noreferrer" href={href}>
              {children}
            </a>
          ),
        }}
      >
        {text}
      </Markdown>
    </div>
  );
});
