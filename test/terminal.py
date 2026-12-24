"""Optional TUI integration check (Unix, Python 3, pexpect). No live model or API key."""
import json
import os
from pathlib import Path
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from tempfile import TemporaryDirectory

import pexpect

ROOT = Path(__file__).resolve().parents[1]
SUGGESTION = '给解析函数补上单元测试，覆盖空字符串。'
OFFER = '这一版落地，我顺手验一下？'
REQUEST = '等这版提交后再帮我跑一遍测试。'
REPLY = '我已添加解析函数，尚未添加单元测试。'
SUMMARY = '解析已完成，下一步验证空字符串。'


def pi_env(agent):
    env = {key: value for key, value in os.environ.items() if not key.startswith('PI_NEXT_PROMPT_')}
    env.update(PI_CODING_AGENT_DIR=str(agent), PI_OFFLINE='1', TERM='xterm-256color',
               HOME=str(agent), PI_CODING_AGENT_SESSION_DIR=str(agent / 'sessions'))
    return env


class Mock(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        self.server.requests.append(body)
        n = len(self.server.requests)
        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream')
        self.end_headers()
        # Split the marker across frames long enough for Pi to render each partial update.
        parts = [REPLY + str(n)]
        if self.server.smart:
            if n == 6:
                self.server.started.set()
                self.server.release.wait(6)
            if n % 2 == 0:
                parts = [json.dumps({'reply': 'result', 'user': SUGGESTION if n == 2 else REQUEST}, ensure_ascii=False)]
        elif n not in (3, 4):
            draft = {'text': SUGGESTION, 'role': 'user'}
            if n >= 6:
                draft = {'text': OFFER, 'role': 'assistant'}
                if n != 8:
                    draft['rewrite'] = {'text': REQUEST, 'role': 'user'}
            payload = json.dumps(draft, ensure_ascii=False)
            parts += ['\n<!', '--pi-ne', 'xt:', payload[:15], payload[15:], '-->']
        try:
            self.send_parts(parts, n)
        except (BrokenPipeError, ConnectionResetError):
            if not self.server.smart or n != 6:
                raise

    def send_parts(self, parts, n):
        for chunk in parts + [None]:
            delta = {'content': chunk} if chunk else {}
            if chunk == parts[0]:
                delta['role'] = 'assistant'
            event = {'id': f'chatcmpl-{n}', 'object': 'chat.completion.chunk',
                     'model': 'local-test', 'created': int(time.time()),
                     'choices': [{'index': 0, 'delta': delta, 'finish_reason': None if chunk else 'stop'}]}
            self.wfile.write(('data: ' + json.dumps(event) + '\n\n').encode())
            time.sleep(0.08)
        self.wfile.write(b'data: [DONE]\n\n')


def check_smart(proc, server, agent, submit, mode):
    submit('/predict')
    proc.expect_exact('额外请求 0 次')
    assert 'smart' in proc.before and not server.requests
    submit('请添加解析函数')
    proc.expect_exact('[Tab/→]')
    assert REPLY + '1' in proc.before and SUGGESTION in proc.before
    assert len(server.requests) == 2
    proc.send('\x1b[C')
    proc.expect_exact(SUGGESTION)
    time.sleep(0.2)
    assert len(server.requests) == 2
    submit(' 用 Python。')
    proc.expect_exact('[Tab/→]')
    assert len(server.requests) == 4
    assert REQUEST in proc.before
    sent = server.requests[2]['messages'][-1]
    assert sent['role'] == 'user' and SUGGESTION + ' 用 Python。' in str(sent), sent
    proc.send('\033')
    time.sleep(0.25)
    submit('/predict model mock/small')
    proc.expect_exact('使用该模型处理最近问答')
    submit('看看覆盖率')
    proc.expect_exact(REPLY + '5')
    assert server.started.wait(4), 'prediction did not start'
    proc.send('草稿')
    proc.expect_exact('草稿')
    proc.send('\x15')  # Clear the draft while the provider is still producing the old prediction.
    time.sleep(0.2)
    server.release.set()
    time.sleep(0.35)
    submit('/predict')
    proc.expect_exact('后台预测已取消')
    assert '[Tab/→]' not in proc.before and REQUEST not in proc.before
    submit('再查一次')
    proc.expect_exact('[Tab/→]')
    assert REQUEST in proc.before
    proc.send('\t')
    proc.expect_exact(REQUEST)
    assert len(server.requests) == 8
    proc.send('\x15')
    time.sleep(0.2)
    submit('/predict off')
    proc.expect_exact('本次会话已关闭下一句预测')
    submit('已关闭')
    proc.expect_exact(REPLY + '9')
    time.sleep(0.75)
    assert len(server.requests) == 9
    for i, body in enumerate(server.requests, 1):
        messages = body['messages']
        assert '<!--pi-next:' not in str(messages)
        if i % 2:
            assert body['model'] == 'local-test'
            assert len([m for m in messages if m['role'] == 'assistant']) == i // 2
            assert REQUEST not in str(messages)
            assert '"assistant":' not in str(messages)
        else:
            assert body['model'] == ('local-test' if i < 6 else 'small')
            assert not body.get('tools')
            assert [m['role'] for m in messages] == ['system', 'user']
            lines = messages[-1]['content'].splitlines()
            assert lines[-1] == "Output:"
            log = lines[:-1]
            assert len(log) == i
            assert [line.partition(': ')[0] for line in log] == ['Human', 'Assistant'] * (i // 2)
            assert json.loads(log[-1].partition(': ')[2]) == REPLY + str(i - 1)
            assert json.loads(log[0].partition(': ')[2]) == '请添加解析函数'
            assert REQUEST not in str(messages)
    files = list((agent / 'sessions').rglob('*.jsonl'))
    assert len(files) == 1
    raw = files[0].read_text()
    assert REQUEST not in raw and '<!--pi-next:' not in raw and '草稿' not in raw
    messages = [json.loads(line).get('message', {}) for line in raw.splitlines()]
    users = [m for m in messages if m.get('role') == 'user']
    replies = [m['content'][0]['text'] for m in messages if m.get('role') == 'assistant']
    assert len(users) == 5 and SUGGESTION + ' 用 Python。' in str(users[1])
    assert replies == [REPLY + str(i) for i in [1, 3, 5, 7, 9]]
    print(mode, 'smart OK: 5 prompts, 4 predictions, Right, Tab, cancellation, clean history', flush=True)


def check(mode, smart=False):
    with TemporaryDirectory() as directory, ThreadingHTTPServer(('127.0.0.1', 0), Mock) as server:
        server.smart = smart
        server.started = threading.Event()
        server.release = threading.Event()
        server.requests = []
        threading.Thread(target=server.serve_forever, daemon=True).start()
        agent = Path(directory)
        (agent / 'pi-next-prompt.ts').write_bytes((ROOT / 'pi-next-prompt.ts').read_bytes())
        config = {'providers': {'mock': {'baseUrl': f'http://127.0.0.1:{server.server_port}/v1',
                  'api': 'openai-completions', 'apiKey': 'demo', 'models': [{'id': 'local-test'}, {'id': 'small'}]}}}
        (agent / 'models.json').write_text(json.dumps(config))
        env = pi_env(agent)
        env.update(PI_NEXT_PROMPT_RECAP='0', PI_NEXT_PROMPT_CACHE='0')
        args = ['--no-approve', '--no-extensions', '--no-tools', '--no-skills', '--no-mcp',
                '--tui-mode', mode, '--model', 'mock/local-test', '-e', './pi-next-prompt.ts']
        proc = pexpect.spawn(str(ROOT / 'node_modules/.bin/pi'), args, encoding='utf-8', timeout=8,
                             env=env, dimensions=(33, 90), cwd=directory)

        def submit(text):
            proc.send(text)
            time.sleep(0.16)
            proc.send('\r')

        try:
            proc.expect_exact('pi-next-prompt.ts')
            time.sleep(0.4)
            submit('/predict test')
            proc.expect_exact('[Tab/→]')
            assert '本地预览' in proc.before and not server.requests
            proc.send('\033')
            time.sleep(0.25)
            if smart:
                return check_smart(proc, server, agent, submit, mode)
            submit('/predict inline')
            proc.expect_exact('随回复生成')
            submit('请添加解析函数')
            proc.expect_exact('[Tab/→]')
            assert REPLY + '1' in proc.before and proc.before.count(SUGGESTION) == 1, proc.before
            assert '<!' not in proc.before and 'pi-ne' not in proc.before, proc.before
            assert len(server.requests) == 1
            proc.send('\t')
            proc.expect_exact(SUGGESTION)
            time.sleep(0.2)
            assert len(server.requests) == 1
            proc.send('\r')
            proc.expect_exact('[Tab/→]')
            assert len(server.requests) == 2
            assert server.requests[1]['messages'][-1]['role'] == 'user'
            assert SUGGESTION in str(server.requests[1]['messages'][-1])
            proc.send('\033')
            time.sleep(0.2)
            submit('这次没有下一句')
            proc.expect_exact(REPLY + '3')
            time.sleep(0.45)
            assert len(server.requests) == 3
            submit('/predict')
            proc.expect_exact('未收到预测标记')
            assert '[Tab/→]' not in proc.before
            submit('/predict off')
            proc.expect_exact('本次会话已关闭下一句预测')
            assert '[Tab/→]' not in proc.before
            submit('关闭后试一下')
            proc.expect_exact(REPLY + '4')
            time.sleep(0.45)
            submit('/predict on')
            proc.expect_exact('下一句预测已开启')
            submit('/predict strong')
            proc.expect_exact('增强模式')
            submit('再试一次')
            proc.expect_exact('[Tab/→]')
            time.sleep(0.35)
            assert len(server.requests) == 5
            proc.send('\033')
            time.sleep(0.2)
            submit('还有哪些测试？')
            proc.expect_exact('[Tab/→]')
            assert REPLY + '6' in proc.before and REQUEST in proc.before and OFFER not in proc.before
            proc.send('\t')
            proc.expect_exact(REQUEST)
            assert len(server.requests) == 6
            proc.send('\r')
            proc.expect_exact('[Tab/→]')
            assert len(server.requests) == 7
            last = server.requests[-1]['messages'][-1]
            assert last['role'] == 'user' and REQUEST in str(last) and OFFER not in str(last)
            proc.send('\033')
            time.sleep(0.2)
            submit('/predict')
            proc.expect_exact('模型已改写为用户口吻')
            submit('再检查一次')
            proc.expect_exact(REPLY + '8')
            time.sleep(0.9)
            submit('/predict')
            proc.expect_exact('缺少用户口吻的建议')
            assert '[Tab/→]' not in proc.before and OFFER not in proc.before
            assert len(server.requests) == 8
            for i, request in enumerate(server.requests, 1):
                messages = request['messages']
                system = [m for m in messages if m['role'] in ('developer', 'system')]
                history = [m for m in messages if m['role'] == 'assistant']
                assert ('<!--pi-next:' in str(system)) == (i != 4), i
                assert ('"rewrite"' in str(system)) == (i != 4), i
                assert OFFER not in str(history)
                assert '<!--pi-next:' not in str(history) and SUGGESTION not in str(history)
                assert ('<!--pi-next:' in str(messages[-1])) == (i >= 5)
                assert len(history) == i - 1
            files = list((agent / 'sessions').rglob('*.jsonl'))
            assert len(files) == 1, files
            entries = [json.loads(line) for line in files[0].read_text().splitlines()]
            users = [e['message'] for e in entries if e.get('message', {}).get('role') == 'user']
            assert len(users) == 8 and '<!--pi-next:' not in str(users)
            replies = [e['message'] for e in entries if e.get('message', {}).get('role') == 'assistant']
            assert [m['content'][0]['text'] for m in replies] == [REPLY + str(i) for i in range(1, 9)]
            assert '<!--pi-next:' not in str(replies) and SUGGESTION not in str(replies)
            assert REQUEST in str(users[-2]) and OFFER not in str(users)
            print(mode, 'OK: 8 prompts, 8 requests, 8 clean assistant messages')
        finally:
            proc.close(force=True)
            server.shutdown()



class AnthropicMock(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        self.server.requests.append(body)
        n = len(self.server.requests)
        recap = 'The user is returning.' in str(body['messages'][-1])
        answer = ('先补上空值测试。' if recap else REPLY) + str(n)
        instant = '"recap"' in str(body['messages'][-1])
        predict = 'Predict the human' in str(body['messages'][-1]) or instant
        if instant:
            if hasattr(self.server, 'dispatched'):
                self.server.dispatched.set()
                self.server.resume.wait(timeout=6)
            answer = json.dumps({'reply': 'result', 'user': SUGGESTION, 'recap': SUMMARY + str(n)}, ensure_ascii=False)
        elif predict:
            answer = json.dumps({'reply': 'result', 'user': SUGGESTION}, ensure_ascii=False)
        usage = dict(input_tokens=30, output_tokens=1, cache_read_input_tokens=5000 if recap or predict else 0,
                     cache_creation_input_tokens=0 if recap or predict else 5000)
        msg = dict(id=f'msg_{n}', type='message', role='assistant', model=body['model'],
                   content=[], stop_reason=None, stop_sequence=None, usage=usage)
        events = [
            dict(type='message_start', message=msg),
            dict(type='content_block_start', index=0, content_block=dict(type='text', text='')),
            dict(type='content_block_delta', index=0, delta=dict(type='text_delta', text=answer)),
            dict(type='content_block_stop', index=0),
            dict(type='message_delta', delta=dict(stop_reason='end_turn', stop_sequence=None), usage=dict(output_tokens=8)),
            dict(type='message_stop'),
        ]
        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream')
        self.end_headers()
        for event in events:
            self.wfile.write((f"event: {event['type']}\ndata: {json.dumps(event)}\n\n").encode())


def check_defaults(proc, server, agent, submit, mode):
    settings = agent / 'pi-next-prompt.json'
    assert not settings.exists()
    submit('请检查解析函数')
    proc.expect_exact('[Tab/→]')
    assert REPLY + '1' in proc.before and SUMMARY + '2' in proc.before and SUGGESTION in proc.before, proc.before
    submit('/predict')
    proc.expect_exact('额外请求 1 次')
    assert 'smart' in proc.before and '跟随当前' in proc.before, proc.before
    assert len(server.requests) == 2
    main, combined = server.requests
    assert main['model'] == combined['model'] == 'local-test'
    assert main['tools'] and main['tools'] == combined['tools']
    assert main['system'] == combined['system']
    assert 'cache_control' in str(main['messages'][-1])
    assert main['messages'] == combined['messages'][:-2]
    assert combined['messages'][-2] == {'role': 'assistant', 'content': REPLY + '1'}
    assert '"recap"' in combined['messages'][-1]['content']
    assert 'cache_control' not in str(combined['messages'][-2:])
    assert not settings.exists()
    print(mode, 'defaults OK: smart, current model, shared prefix, instant pair, no settings written', flush=True)


def check_recap(mode, automatic=False, *, defaults=False):
    with TemporaryDirectory() as directory, ThreadingHTTPServer(('127.0.0.1', 0), AnthropicMock) as server:
        server.requests = []
        threading.Thread(target=server.serve_forever, daemon=True).start()
        agent = Path(directory)
        (agent / 'pi-next-prompt.ts').write_bytes((ROOT / 'pi-next-prompt.ts').read_bytes())
        config = {'providers': {'mock': {'baseUrl': f'http://127.0.0.1:{server.server_port}',
                  'api': 'anthropic-messages', 'apiKey': 'demo', 'models': [{'id': 'local-test'}]}}}
        (agent / 'models.json').write_text(json.dumps(config))
        env = pi_env(agent)
        if not defaults:
            env.update(PI_NEXT_PROMPT_MODE='off', PI_NEXT_PROMPT_RECAP='1',
                       PI_NEXT_PROMPT_MODEL='current', PI_NEXT_PROMPT_CACHE='0')
        args = ['--no-approve', '--no-extensions', '--tools', 'read', '--no-skills', '--no-mcp',
                '--tui-mode', mode, '--model', 'mock/local-test', '-e', './pi-next-prompt.ts']
        proc = pexpect.spawn(str(ROOT / 'node_modules/.bin/pi'), args, encoding='utf-8', timeout=12,
                             env=env, dimensions=(33, 90), cwd=directory)

        def submit(text):
            proc.send(text)
            time.sleep(0.16)
            proc.send('\r')

        try:
            proc.expect_exact('pi-next-prompt.ts')
            time.sleep(0.4)
            if defaults:
                return check_defaults(proc, server, agent, submit, mode)
            for i in range(1, 4):
                submit('请检查解析函数 ' + str(i))
                proc.expect_exact(REPLY + str(i))
                time.sleep(0.4)
            if automatic:
                proc.send('\x1b[O')
                proc.expect_exact('先补上空值测试。', timeout=195)
                proc.send('\x1b[I')
            else:
                submit('/recap')
                proc.expect_exact('先补上空值测试。')
            assert len(server.requests) == 4
            main, recap = server.requests[-2:]
            assert main['tools'] and main['tools'] == recap['tools']
            assert main['model'] == recap['model'] and main['system'] == recap['system']
            assert recap['messages'][:-2] == main['messages']
            assert recap['messages'][-2] == {'role': 'assistant', 'content': REPLY + '3'}
            assert recap['messages'][-1]['role'] == 'user'
            assert 'cache_control' in str(main['messages'][-1])
            assert 'cache_control' not in str(recap['messages'][-2:])
            submit('/recap status')
            proc.expect_exact('缓存读取 5000 tokens')
            submit('继续测试')
            proc.expect_exact(REPLY + '5')
            assert '先补上空值测试' not in str(server.requests[-1])
            sessions = list((agent / 'sessions').rglob('*.jsonl'))
            assert len(sessions) == 1 and '先补上空值测试' not in sessions[0].read_text()
            submit('/recap off')
            proc.expect_exact('自动回顾已关闭')
            submit('/predict on')
            proc.expect_exact('下一句预测已开启')
            submit('/predict cache on')
            proc.expect_exact('主会话缓存复用已开启')
            submit('再检查一次')
            proc.expect_exact('[Tab/→]')
            assert SUGGESTION in proc.before
            assert len(server.requests) == 7
            main, smart = server.requests[-2:]
            for key in ('system', 'tools', 'model'):
                assert main[key] == smart[key]
            assert main['messages'] == smart['messages'][:-2]
            assert smart['messages'][-2] == {'role': 'assistant', 'content': REPLY + '6'}
            assert 'cache_control' not in str(smart['messages'][-2:])
            assert 'Predict the human' in smart['messages'][-1]['content']
            assert SUGGESTION not in sessions[0].read_text()
            submit('/recap instant')
            proc.expect_exact('即时回顾已开启')
            submit('接下来要验证什么？')
            proc.expect_exact('[Tab/→]')
            assert SUMMARY + '9' in proc.before and SUGGESTION in proc.before, proc.before
            assert len(server.requests) == 9
            main, combined = server.requests[-2:]
            assert main['messages'] == combined['messages'][:-2]
            assert combined['messages'][-2] == {'role': 'assistant', 'content': REPLY + '8'}
            assert '"recap"' in combined['messages'][-1]['content']
            assert 'cache_control' not in str(combined['messages'][-2:])
            proc.send('\t')
            proc.expect_exact(SUGGESTION)
            assert len(server.requests) == 9
            proc.send('\r')
            proc.expect_exact(SUMMARY + '11')
            assert len(server.requests) == 11
            sent = server.requests[9]['messages'][-1]
            assert sent['role'] == 'user' and SUGGESTION in str(sent), sent
            assert SUMMARY not in str(server.requests[9:])
            history = sessions[0].read_text()
            assert SUGGESTION in history and SUMMARY not in history
            # Dismiss the widget, then request it again on the same session leaf.
            # Two instant pairs, one standalone recap and one prediction cost four calls.
            submit('/predict')
            proc.expect_exact('额外请求 4 次')
            submit('/recap')
            proc.expect_exact(SUMMARY + '11')
            assert len(server.requests) == 11
            submit('/recap refresh')
            proc.expect_exact('先补上空值测试。12')
            assert len(server.requests) == 12
            refresh = server.requests[-1]
            assert refresh['model'] == main['model']
            assert 'The user is returning.' in str(refresh['messages'][-1])
            assert SUMMARY not in str(refresh)
            submit('/predict')
            proc.expect_exact('额外请求 5 次')
            submit('/recap')
            proc.expect_exact('先补上空值测试。12')
            assert len(server.requests) == 12
            assert '先补上空值测试' not in sessions[0].read_text()

            settings = agent / 'pi-next-prompt.json'
            assert not settings.exists()
            submit('/predict save')
            proc.expect_exact('配置已保存')
            expected = {'mode': 'smart', 'model': 'current', 'cache': True, 'recap': 'instant'}
            assert json.loads(settings.read_text()) == expected
            submit('/recap away')
            proc.expect_exact('离开后回顾已开启')
            assert json.loads(settings.read_text()) == expected
            submit('/recap off')
            proc.expect_exact('自动回顾已关闭')
            submit('/recap on')
            proc.expect_exact('回顾已开启')
            submit('/predict save')
            proc.expect_exact('配置已保存')
            assert json.loads(settings.read_text()) == {**expected, 'recap': 'away'}
            submit('/predict reset')
            proc.expect_exact('配置已重置')
            assert not settings.exists()
            assert len(server.requests) == 12
            # The slash and command text pass through the actual editor before the handler.
            submit('/predict smart')
            proc.expect_exact('下一句预测已开启')
            submit('/predict cache on')
            proc.expect_exact('主会话缓存复用已开启')
            submit('/recap instant')
            proc.expect_exact('即时回顾已开启')
            server.dispatched, server.resume = threading.Event(), threading.Event()
            submit('再试一次')
            proc.expect_exact(REPLY + '13')
            assert server.dispatched.wait(timeout=4)
            submit('/recap')
            time.sleep(0.3)
            server.resume.set()
            proc.expect_exact(SUMMARY + '14')
            assert len(server.requests) == 14
            print(mode, 'automatic' if automatic else 'manual',
                  'recap + smart OK: prefix, instant pair, clean history, redisplay, refresh, settings, in-flight join', flush=True)
        finally:
            proc.close(force=True)
            server.shutdown()


if __name__ == '__main__':
    wait_for_blur = os.environ.get('TEST_AUTO_RECAP') == '1'
    check_recap('regular', defaults=True)
    check_recap('fullscreen', defaults=True)
    check_recap('regular', wait_for_blur)
    check_recap('fullscreen', wait_for_blur)
    check('regular', smart=True)
    check('fullscreen', smart=True)
    check('regular')
    check('fullscreen')
