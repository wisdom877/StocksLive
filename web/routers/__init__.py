"""按域拆分的路由包（批次4架构）：每个模块一个 APIRouter，app.py 在原位置 include，
保证路由注册顺序与拆分前逐条一致。共享依赖统一从 webcore 取，不反向 import app。"""
