/**
 * Netlify Edge Function - API 中转代理
 * 
 * 核心功能：
 * 1. 解析模型名称格式：https://api.ltzy.top###g#l#m#-#5#.#2#
 *    - ### 分隔 API 地址和模型名
 *    - # 分隔模型名字符
 * 2. 转发请求到目标 API
 * 3. 支持 SSE 流式透传
 */

export default async (request, context) => {
  const url = new URL(request.url);
  const path = url.pathname;

  // CORS 头
  const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
  };

  // 处理预检请求
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: corsHeaders,
    });
  }

  // 模型列表接口
  if (path === '/v1/models') {
    return new Response(
      JSON.stringify({
        object: 'list',
        data: [
          { id: 'proxy', object: 'model', created: 0, owned_by: 'proxy' },
        ],
      }),
      {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          ...corsHeaders,
        },
      }
    );
  }

  // 聊天补全接口
  if (path === '/v1/chat/completions' && request.method === 'POST') {
    try {
      const body = await request.json();
      const originalModel = body.model || '';
      const authHeader = request.headers.get('Authorization');

      if (!authHeader) {
        return new Response(
          JSON.stringify({ error: 'Missing Authorization header' }),
          {
            status: 401,
            headers: { 'Content-Type': 'application/json', ...corsHeaders },
          }
        );
      }

      // 解析模型名称
      const { apiUrl, realModel } = parseModelName(originalModel);

      if (!apiUrl || !realModel) {
        return new Response(
          JSON.stringify({ 
            error: 'Invalid model format. Expected: https://api.example.com###m#o#d#e#l' 
          }),
          {
            status: 400,
            headers: { 'Content-Type': 'application/json', ...corsHeaders },
          }
        );
      }

      // 替换模型名
      body.model = realModel;
      const isStream = body.stream === true;

      console.log(`[代理] ${originalModel} -> ${apiUrl} | model=${realModel} | stream=${isStream}`);

      // 构建目标 URL
      const targetUrl = `${apiUrl.replace(/\/$/, '')}/v1/chat/completions`;

      // 转发请求
      const upstreamResponse = await fetch(targetUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': authHeader,
          ...(isStream ? { 'Accept': 'text/event-stream' } : {}),
        },
        body: JSON.stringify(body),
      });

      if (!upstreamResponse.ok) {
        const errorText = await upstreamResponse.text();
        return new Response(errorText, {
          status: upstreamResponse.status,
          headers: { 'Content-Type': 'application/json', ...corsHeaders },
        });
      }

      // 流式响应处理
      if (isStream) {
        const contentType = upstreamResponse.headers.get('content-type') || '';
        
        if (contentType.includes('text/event-stream')) {
          // 真流式透传
          return new Response(upstreamResponse.body, {
            status: upstreamResponse.status,
            headers: {
              'Content-Type': 'text/event-stream',
              'Cache-Control': 'no-cache',
              'Connection': 'keep-alive',
              ...corsHeaders,
            },
          });
        } else {
          // 上游不支持流式，降级为 JSON
          const responseBody = await upstreamResponse.text();
          return new Response(responseBody, {
            status: upstreamResponse.status,
            headers: { 'Content-Type': 'application/json', ...corsHeaders },
          });
        }
      }

      // 非流式响应
      return new Response(upstreamResponse.body, {
        status: upstreamResponse.status,
        headers: {
          'Content-Type': 'application/json',
          ...corsHeaders,
        },
      });

    } catch (error) {
      console.error('[代理] 错误:', error);
      return new Response(
        JSON.stringify({ error: `Proxy error: ${error.message}` }),
        {
          status: 500,
          headers: { 'Content-Type': 'application/json', ...corsHeaders },
        }
      );
    }
  }

  // 默认响应
  return new Response(
    JSON.stringify({ 
      message: 'API Proxy Running',
      endpoints: ['/v1/models', '/v1/chat/completions'],
      format: 'https://api.example.com###m#o#d#e#l'
    }),
    {
      status: 200,
      headers: { 'Content-Type': 'application/json', ...corsHeaders },
    }
  );
};

/**
 * 解析模型名称
 * 格式: https://api.ltzy.top###g#l#m#-#5#.#2#
 * 返回: { apiUrl: 'https://api.ltzy.top', realModel: 'glm-5.2' }
 */
function parseModelName(encodedModel) {
  if (!encodedModel) return { apiUrl: '', realModel: '' };

  // 检查是否包含分隔符 ###
  const separatorIndex = encodedModel.indexOf('###');
  if (separatorIndex === -1) {
    // 没有分隔符，原样返回（兼容模式）
    return { apiUrl: '', realModel: encodedModel.replace(/#/g, '') };
  }

  // 提取 API 地址
  const apiUrl = encodedModel.substring(0, separatorIndex).trim();

  // 提取并解码模型名（移除所有 #）
  const encodedModelName = encodedModel.substring(separatorIndex + 3);
  const realModel = encodedModelName.replace(/#/g, '').trim();

  return { apiUrl, realModel };
}
